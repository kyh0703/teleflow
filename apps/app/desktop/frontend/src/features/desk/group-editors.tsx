import { FileUp, LockKeyhole, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { MAX_VALUES_BYTES } from '@/features/scenario/builder/lib/values-csv';
import { useI18n } from '@/lib/i18n/provider';
import { groupSize, inputError, parseAccounts, parsePairs, type Group, type Match } from './group-input';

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

interface GroupEditorProps {
  title: string;
  group: Group;
  disabled: boolean;
  onApply: (group: Group) => void;
}

export function GroupEditor({ title, group, disabled, onApply }: GroupEditorProps) {
  const ko = useI18n().locale === 'ko';
  const [draft, setDraft] = useState(group);
  const [keepPassword, setKeepPassword] = useState(Boolean(group.authPassword));
  const csv = useCsvImport(ko, (text) => {
    const next = parseAccounts(text, ko);
    if (typeof next === 'string') return next;
    setDraft(next);
    setKeepPassword(false);
  });
  const error = csv.error ?? inputError(draft, ko);
  const locked = disabled || csv.busy;
  const count = groupSize(draft);
  const accounts = draft.dnAccounts;
  return (
    <form
      className="min-w-0 space-y-5"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!locked && !error) onApply(draft);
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
      <fieldset className="min-w-0 space-y-4" disabled={locked}>
        <div className="grid grid-cols-2 gap-3">
          {(['startDn', 'endDn'] as const).map((key, i) => (
            <label key={key} className="grid min-w-0 gap-1.5 text-[13px] font-medium">
              {i === 0 ? (ko ? '시작 DN' : 'Start DN') : ko ? '끝 DN' : 'End DN'}
              <Input
                className="font-mono"
                inputMode="numeric"
                value={draft[key]}
                readOnly={!!accounts}
                aria-invalid={!count}
                onChange={(event) => {
                  csv.setError(undefined);
                  setDraft({ ...draft, [key]: event.target.value.trim() });
                }}
              />
            </label>
          ))}
        </div>
        {!!count && (
          <p className="-mt-2 text-xs tabular-nums text-muted-foreground" aria-live="polite">
            {ko ? `단말 ${count.toLocaleString('ko')}대` : `${count.toLocaleString('en')} ${count === 1 ? 'line' : 'lines'}`}
          </p>
        )}
        {!accounts && (
          <div className="space-y-1.5">
            <div className="flex items-end gap-2">
              <label className="grid min-w-0 flex-1 gap-1.5 text-[13px] font-medium">
                {ko ? '공통 비밀번호' : 'Shared password'}
                <Input
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    keepPassword
                      ? ko
                        ? '기존 비밀번호 유지'
                        : 'Keep current password'
                      : ko
                        ? '인증이 없으면 비워 두세요'
                        : 'Leave blank for no authentication'
                  }
                  onChange={(event) => {
                    csv.setError(undefined);
                    setKeepPassword(false);
                    setDraft({ ...draft, authPassword: event.target.value });
                  }}
                />
              </label>
              {keepPassword && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setKeepPassword(false);
                    setDraft({ ...draft, authPassword: '' });
                  }}
                >
                  {ko ? '지우기' : 'Clear'}
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {ko ? '각 단말의 DN을 인증 ID로 사용합니다.' : 'Each DN is used as its own auth ID.'}
            </p>
          </div>
        )}
        <div className="space-y-2 border-t pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
              <LockKeyhole aria-hidden className="size-3.5" />
              {ko ? 'DN별 계정' : 'Per-DN accounts'}
            </span>
            {csv.picker}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {ko ? '첫 줄은 ' : 'Header: '}
            <code className="font-mono text-foreground">dn,authId,password</code>
            {ko
              ? '. 연속된 DN을 한 줄에 하나씩 입력하세요. 파일을 불러오면 번호 범위와 비밀번호가 바뀝니다.'
              : '. Include each consecutive DN once. Importing replaces the range and password.'}
          </p>
          {accounts && (
            <Button
              className="text-xs"
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                csv.setError(undefined);
                setDraft({ startDn: draft.startDn, endDn: draft.endDn, authPassword: '' });
              }}
            >
              <X aria-hidden />
              {ko ? '계정 CSV 해제' : 'Remove account CSV'}
            </Button>
          )}
        </div>
      </fieldset>
      <EditorFooter error={error} disabled={locked} />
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
