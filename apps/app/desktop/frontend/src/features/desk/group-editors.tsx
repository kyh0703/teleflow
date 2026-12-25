import { FileUp, LockKeyhole } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { formatRegisterProfileError } from '@/features/register-profiles/api';
import { dnBlocks } from '@/features/register-profiles/coverage';
import { MAX_VALUES_BYTES } from '@/features/scenario/builder/lib/values-csv';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { groupSize, inputError, parsePairs, type Group, type Match } from './group-input';
import { coverGroups, useAppliedProfile } from './register-profile';

const maxBlocks = 50;

function useCsvImport(ko: boolean, onRead: (text: string) => string | undefined) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function load(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_VALUES_BYTES) {
      setError(ko ? '1MB 이하의 CSV 파일을 선택하세요.' : 'Choose a CSV file up to 1 MB.');
      return;
    }
    setBusy(true);
    setError(undefined);
    let text: string;
    try {
      text = await file.text();
    } catch {
      setError(ko ? '파일을 읽지 못했습니다. 다른 파일을 선택하세요.' : 'Cannot read the file. Choose another CSV.');
      return;
    } finally {
      setBusy(false);
    }
    setError(onRead(text));
  }

  const picker = (
    <label className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
      <FileUp aria-hidden className="size-3.5" />
      {busy ? (ko ? '읽는 중…' : 'Reading…') : ko ? 'CSV 불러오기' : 'Import CSV'}
      <Input
        className="sr-only"
        type="file"
        accept=".csv,text/csv"
        onChange={(event) => {
          void load(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
    </label>
  );
  return { busy, error, setError, picker };
}

function EditorFooter({ error, disabled }: { error?: string; disabled: boolean }) {
  const ko = useI18n().locale === 'ko';
  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter className="flex-row justify-end gap-2 border-t pt-4 sm:space-x-0">
        <DialogClose asChild>
          <Button type="button" variant="outline">
            {ko ? '취소' : 'Cancel'}
          </Button>
        </DialogClose>
        <Button type="submit" disabled={disabled || !!error}>
          {ko ? '적용' : 'Apply'}
        </Button>
      </DialogFooter>
    </>
  );
}

interface RegisterAuthFieldsProps {
  group: Group;
  disabled?: boolean;
  onChange: (group: Group) => void;
}

function ProfileRange({ group, disabled, onChange }: RegisterAuthFieldsProps) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const applied = useAppliedProfile();
  const detail = applied.status === 'ready' ? applied.detail : undefined;
  const blocks = useMemo(() => (detail ? dnBlocks(detail) : []), [detail]);
  if (applied.status !== 'ready') {
    return (
      <p
        role="status"
        className={cn('text-xs leading-5', applied.status === 'pending' ? 'text-muted-foreground' : 'text-destructive')}
      >
        {applied.status === 'pending'
          ? ko
            ? '프로파일 확인 중…'
            : 'Checking the profile…'
          : applied.status === 'none'
            ? messages.registerProfiles.errors.required
            : formatRegisterProfileError(applied.error, messages.registerProfiles.errors)}
      </p>
    );
  }
  const { name } = applied.profile;
  const { total, matched } = coverGroups(applied.detail, [{ startDn: group.startDn, endDn: group.endDn || group.startDn }]);
  const fill = ko ? '프로파일에서 DN 채우기' : 'Fill DNs from profile';
  const shown = blocks.length > maxBlocks ? blocks.slice(0, maxBlocks) : blocks;
  const selected = shown.find((block) => block.startDn === group.startDn && block.endDn === group.endDn);
  return (
    <>
      <p
        role="status"
        className={cn('text-xs leading-5 tabular-nums', matched < total ? 'text-destructive' : 'text-muted-foreground')}
      >
        {!total
          ? name
          : ko
            ? `${name} · DN ${total.toLocaleString(locale)}개 중 ${matched.toLocaleString(locale)}개에 계정이 있습니다`
            : `${name} covers ${matched.toLocaleString(locale)} of ${total.toLocaleString(locale)} ${total === 1 ? 'DN' : 'DNs'}`}
      </p>
      {shown.length > 0 && (
        <Select
          value={selected ? `${selected.startDn}-${selected.endDn}` : ''}
          disabled={disabled}
          onValueChange={(value) => {
            const block = shown.find(({ startDn, endDn }) => `${startDn}-${endDn}` === value);
            if (block) onChange({ ...group, startDn: block.startDn, endDn: block.endDn });
          }}
        >
          <SelectTrigger aria-label={fill} className="w-full min-w-0 font-mono text-[13px]">
            <SelectValue placeholder={<span className="font-sans">{fill}</span>} />
          </SelectTrigger>
          <SelectContent position="popper" className="max-w-[min(25rem,90vw)]">
            {shown.map(({ startDn, endDn, count }) => (
              <SelectItem key={`${startDn}-${endDn}`} value={`${startDn}-${endDn}`} className="font-mono">
                {startDn === endDn ? startDn : `${startDn}–${endDn}`}
                {' · '}
                {ko ? `DN ${count.toLocaleString(locale)}개` : `${count.toLocaleString(locale)} ${count === 1 ? 'DN' : 'DNs'}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {blocks.length > maxBlocks && (
        <p className="text-xs leading-5 text-muted-foreground">
          {ko
            ? `DN 블록 ${blocks.length.toLocaleString(locale)}개 중 앞의 ${maxBlocks}개만 표시합니다.`
            : `Showing the first ${maxBlocks} of ${blocks.length.toLocaleString(locale)} DN blocks.`}
        </p>
      )}
    </>
  );
}

export function RegisterAuthFields({ group, disabled, onChange }: RegisterAuthFieldsProps) {
  const ko = useI18n().locale === 'ko';
  return (
    <div className="grid min-w-0 gap-2">
      <label className="flex items-center justify-between gap-2 text-[13px] font-medium">
        <span className="inline-flex items-center gap-1.5">
          <LockKeyhole aria-hidden className="size-3.5" />
          {ko ? 'REGISTER 인증 사용' : 'Use REGISTER auth'}
        </span>
        <Switch
          checked={group.registerAuth}
          disabled={disabled}
          onCheckedChange={(registerAuth) => onChange({ ...group, registerAuth })}
        />
      </label>
      {group.registerAuth && <ProfileRange group={group} disabled={disabled} onChange={onChange} />}
    </div>
  );
}

interface GroupEditorProps {
  title: string;
  group: Group;
  disabled: boolean;
  onApply: (group: Group) => void;
}

export function GroupEditor({ title, group, disabled, onApply }: GroupEditorProps) {
  const ko = useI18n().locale === 'ko';
  const [draft, setDraft] = useState(group);
  const error = inputError(draft, ko);
  const count = groupSize(draft);
  return (
    <form
      className="min-w-0 space-y-5"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!disabled && !error) onApply(draft);
      }}
    >
      <DialogHeader className="pr-6 text-left">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {ko
            ? '한 대만 시험하려면 시작 DN과 끝 DN을 같게 입력하세요.'
            : 'For a single line, enter the same DN in both fields.'}
        </DialogDescription>
      </DialogHeader>
      <fieldset className="min-w-0 space-y-4" disabled={disabled}>
        <div className="grid grid-cols-2 gap-3">
          {(['startDn', 'endDn'] as const).map((key, i) => (
            <label key={key} className="grid min-w-0 gap-1.5 text-[13px] font-medium">
              {i === 0 ? (ko ? '시작 DN' : 'Start DN') : ko ? '끝 DN' : 'End DN'}
              <Input
                className="font-mono"
                inputMode="numeric"
                value={draft[key]}
                aria-invalid={!count}
                onChange={(event) => setDraft({ ...draft, [key]: event.target.value.trim() })}
              />
            </label>
          ))}
        </div>
        {!!count && (
          <p className="-mt-2 text-xs tabular-nums text-muted-foreground" aria-live="polite">
            {ko ? `단말 ${count.toLocaleString('ko')}대` : `${count.toLocaleString('en')} ${count === 1 ? 'line' : 'lines'}`}
          </p>
        )}
        <div className="border-t pt-4">
          <RegisterAuthFields group={draft} disabled={disabled} onChange={setDraft} />
        </div>
      </fieldset>
      <EditorFooter error={error} disabled={disabled} />
    </form>
  );
}

interface PairEditorProps {
  caller: Group;
  receiver: Group;
  pairs: Match['pairs'];
  disabled: boolean;
  onApply: (pairs: NonNullable<Match['pairs']>) => void;
}

export function PairEditor({ caller, receiver, pairs, disabled, onApply }: PairEditorProps) {
  const ko = useI18n().locale === 'ko';
  const [draft, setDraft] = useState(() => pairs?.map(({ from, to }) => `${from},${to}`).join('\n') ?? '');
  const csv = useCsvImport(ko, (text) => {
    const parsed = parsePairs(text, caller, receiver, ko);
    if (typeof parsed === 'string') return parsed;
    setDraft(text);
  });
  const locked = disabled || csv.busy;
  return (
    <form
      className="min-w-0 space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (locked || csv.error) return;
        const next = parsePairs(draft, caller, receiver, ko);
        if (typeof next === 'string') csv.setError(next);
        else onApply(next);
      }}
    >
      <DialogHeader className="pr-6 text-left">
        <DialogTitle>{ko ? 'CSV 번호 매칭' : 'CSV pairing'}</DialogTitle>
        <DialogDescription>
          {ko
            ? '발신 DN과 착신 DN을 쉼표로 구분해 한 줄에 한 쌍씩 입력하세요.'
            : 'Enter one pair per line, with a comma between caller and receiver DNs.'}
        </DialogDescription>
      </DialogHeader>
      <fieldset className="min-w-0 space-y-2" disabled={locked}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <code className="text-sm">from,to</code>
          {csv.picker}
        </div>
        <Textarea
          className="max-h-64 min-h-36 font-mono"
          aria-label={ko ? '번호 쌍' : 'DN pairs'}
          spellCheck={false}
          autoComplete="off"
          value={draft}
          placeholder={`${caller.startDn},${receiver.startDn}`}
          aria-invalid={!!csv.error}
          onChange={(event) => {
            csv.setError(undefined);
            setDraft(event.target.value);
          }}
        />
      </fieldset>
      <EditorFooter error={csv.error} disabled={locked || !draft.trim()} />
    </form>
  );
}
