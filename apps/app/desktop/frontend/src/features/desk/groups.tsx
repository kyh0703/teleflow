import { Link } from '@tanstack/react-router';
import { SettingsLink } from '@/features/settings/components/settings-link';
import {
  ChevronRight,
  Globe2,
  LockKeyhole,
  Network,
  Pencil,
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  Server,
  TableProperties,
} from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getPbxPort, getPbxProfileLabel, getPbxWebSocketPath } from '@/features/settings/pbx-profile';
import { isSingleRegistration } from '@/features/settings/pbx-redundancy';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { GroupEditor, PairEditor } from './group-editors';
import { groupSize, validTarget, type Group, type Match } from './group-input';

export { groupError, type Group, type Match } from './group-input';

interface GroupRouteProps {
  caller: Group;
  receiver: Group;
  match: Match;
  profile: PbxInstanceSettings | undefined;
  profiles: PbxInstanceSettings[];
  onProfile: (id: string) => void;
  onCaller: (value: Group) => void;
  onReceiver: (value: Group) => void;
  onMatch: (value: Match) => void;
  registrationOnly: boolean;
  disabled: boolean;
}

const tile =
  'grid min-w-0 content-between gap-2 rounded-xl border px-3 py-3 text-left shadow-[inset_0_1px_0_rgb(255_255_255/15%)] @min-[40rem]/route:px-4';
const dialog = 'max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl p-5';
const connector = (
  <span
    aria-hidden
    className="mx-auto flex h-5 w-5 rotate-90 items-center self-center text-[var(--flow-edge)] @min-[30rem]/route:w-full @min-[30rem]/route:rotate-0"
  >
    <span className="flex-1 border-t border-dashed border-current" />
    <ChevronRight className="-ml-2.5 size-3.5" />
  </span>
);

interface GroupTileProps {
  role: 'caller' | 'receiver' | 'register';
  group: Group;
  onChange: (value: Group) => void;
  disabled: boolean;
}

function GroupTile({ role, group, onChange, disabled }: GroupTileProps) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const [open, setOpen] = useState(false);
  const incoming = role === 'receiver';
  const Icon = incoming ? PhoneIncoming : role === 'register' ? Phone : PhoneOutgoing;
  const title = incoming
    ? ko
      ? '착신 단말 그룹'
      : 'Receiver group'
    : role === 'register'
      ? ko
        ? '등록 단말 그룹'
        : 'Registration group'
      : ko
        ? '발신 단말 그룹'
        : 'Caller group';
  const size = groupSize(group);
  const count = size.toLocaleString(locale);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="custom"
          disabled={disabled}
          className={cn(
            tile,
            'cursor-pointer items-stretch justify-stretch font-normal whitespace-normal disabled:pointer-events-auto disabled:cursor-not-allowed disabled:opacity-65',
            incoming
              ? 'border-[var(--flow-command-ink)]/20 bg-[var(--flow-command)]/60 text-[var(--flow-command-ink)] enabled:hover:bg-[var(--flow-command)]'
              : 'border-[var(--flow-phone-ink)]/20 bg-[var(--flow-phone)]/60 text-[var(--flow-phone-ink)] enabled:hover:bg-[var(--flow-phone)]',
          )}
        >
          <span className="flex items-center gap-1.5 text-xs font-semibold tracking-tight">
            <Icon aria-hidden className="size-4 shrink-0" />
            {title}
            <Pencil aria-hidden className="ml-auto size-3.5 shrink-0 opacity-70" />
          </span>
          <span className="font-mono text-[17px] leading-tight font-semibold tracking-[-0.045em] wrap-anywhere @min-[38rem]/route:text-xl">
            {group.startDn}
            {group.endDn !== group.startDn && (
              <>
                {' – '}
                {group.endDn}
              </>
            )}
          </span>
          <span className="flex flex-wrap items-center gap-1 text-xs tabular-nums">
            {size
              ? ko
                ? `단말 ${count}대`
                : `${count} ${size === 1 ? 'line' : 'lines'}`
              : ko
                ? 'DN 범위 확인'
                : 'Check DN range'}
            {(group.authPassword || group.dnAccounts) && (
              <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium">
                <LockKeyhole aria-hidden className="size-3" />
                {group.dnAccounts ? 'CSV' : ko ? '공통' : 'Shared'}
              </span>
            )}
          </span>
        </Button>
      </DialogTrigger>
      <DialogContent className={dialog}>
        <GroupEditor
          title={title}
          group={group}
          disabled={disabled}
          onApply={(value) => {
            onChange(value);
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function PbxSelector({
  profile,
  profiles,
  onProfile,
  disabled,
}: Pick<GroupRouteProps, 'profile' | 'profiles' | 'onProfile' | 'disabled'>) {
  const ko = useI18n().locale === 'ko';
  const address =
    profile?.host &&
    `${profile.host}:${getPbxPort(profile.port, profile.transport)}${getPbxWebSocketPath(profile.wsPath, profile.transport) ?? ''}`;
  const available = profiles.some((p) => p.host.trim() && isSingleRegistration(p.registrationPolicy));
  return (
    <div className="grid min-w-0 content-center justify-items-center gap-1.5 text-center">
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
        <Server aria-hidden className="size-4 text-muted-foreground" />
        PBX
        {available && profile && (
          <span className="font-mono text-[11px] font-normal text-muted-foreground">{profile.transport}</span>
        )}
      </span>
      {available ? (
        <>
          <Select value={profile?.id ?? ''} disabled={disabled} onValueChange={onProfile}>
            <SelectTrigger aria-label="PBX" className="min-w-0 gap-1 bg-card/80 px-2 text-[13px] font-medium">
              <SelectValue placeholder={ko ? 'PBX 선택' : 'Select PBX'}>
                {profile && (
                  <span className="min-w-0 truncate" title={getPbxProfileLabel(profile)}>
                    {getPbxProfileLabel(profile)}
                  </span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" className="max-w-[min(25rem,90vw)]">
              {profiles.map((p) => (
                <SelectItem key={p.id} value={p.id} disabled={!p.host.trim() || !isSingleRegistration(p.registrationPolicy)}>
                  <span className="grid min-w-0 gap-0.5 wrap-anywhere">
                    {getPbxProfileLabel(p)}
                    <span className="font-mono text-xs text-muted-foreground">
                      {p.transport} · {p.host}:{getPbxPort(p.port, p.transport)}
                      {getPbxWebSocketPath(p.wsPath, p.transport)}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {address && (
            <span className="max-w-full truncate font-mono text-[11px] text-muted-foreground" title={address}>
              {address}
            </span>
          )}
        </>
      ) : (
        <>
          <Button variant="outline" className="w-full gap-1 text-xs text-[var(--accent-text)]" asChild>
            <SettingsLink section="pbx" disabled={disabled}>
              <Network aria-hidden />
              {ko ? 'PBX 설정' : 'PBX settings'}
            </SettingsLink>
          </Button>
          <span className="text-xs text-muted-foreground">{ko ? '단일 PBX를 추가하세요' : 'Add a single PBX'}</span>
        </>
      )}
    </div>
  );
}

const matchModes = [
  ['sequential', '순차 매칭', 'Sequential'],
  ['random', '랜덤 매칭', 'Random'],
  ['roundRobin', '순환 매칭', 'Round robin'],
  ['csv', 'CSV 매칭', 'CSV pairs'],
] as const;

type MatchProps = Pick<GroupRouteProps, 'match' | 'onMatch' | 'disabled'>;

function Target({ match, onMatch, disabled }: MatchProps) {
  const ko = useI18n().locale === 'ko';
  const external = match.mode === 'external';
  return (
    <label
      className={
        external
          ? cn(tile, 'border-[var(--flow-event-ink)]/20 bg-[var(--flow-event)]/55 text-[var(--flow-event-ink)]')
          : 'flex min-w-0 flex-1 items-center gap-2'
      }
    >
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap">
        {external && <Globe2 aria-hidden className="size-4" />}
        {external ? (ko ? '외부 번호' : 'External number') : ko ? '큐 대표번호' : 'Queue number'}
      </span>
      <Input
        className="min-w-0 bg-card/80 px-2 font-mono text-foreground"
        type="tel"
        placeholder={external ? (ko ? '번호 입력' : 'Enter number') : (ko ? '예: 8000' : 'e.g. 8000')}
        autoComplete="off"
        disabled={disabled}
        value={match.target}
        aria-invalid={!!match.target && !validTarget(match.target)}
        onChange={(event) => onMatch({ ...match, target: event.target.value.trim() })}
      />
    </label>
  );
}

function Matching({
  caller,
  receiver,
  match,
  onMatch,
  disabled,
}: MatchProps & Pick<GroupRouteProps, 'caller' | 'receiver'>) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const [open, setOpen] = useState(false);
  const label = ko ? '번호 매칭' : 'DN matching';
  const size = groupSize(caller);
  const pairCount = match.pairs?.length.toLocaleString(locale);
  if (match.mode === 'external') return null;
  if (match.mode === 'pilot' || match.mode === 'queue') {
    return (
      <div className="grid gap-2 border-t pt-3">
        <Target match={match} onMatch={onMatch} disabled={disabled} />
        <label className="flex items-center justify-between gap-2 text-[13px] font-medium">
          {ko ? 'UAS 독립 수신' : 'Independent UAS'}
          <Switch checked={match.mode === 'queue'} disabled={disabled} onCheckedChange={on => onMatch({ ...match, mode: on ? 'queue' : 'pilot' })} />
        </label>
        <p className="text-xs leading-5 text-muted-foreground">
          {match.mode === 'queue'
            ? ko ? 'CTI가 스킬에 따라 분배한 전화와 외부 발신을 받습니다. 발신이 끝나도 UAS는 종료할 때까지 대기합니다.' : 'Accept CTI-routed and external calls. UAS keeps listening after UAC finishes until stopped.'
            : ko ? '이번 시험의 원 발신 DN과 일치하는 전화만 받습니다.' : 'Accept only calls matching an original caller DN from this run.'}
        </p>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-[13px] font-medium">{label}</span>
      <Select
        value={match.mode}
        disabled={disabled}
        onValueChange={(value) => {
          const mode = matchModes.find(([key]) => key === value)?.[0];
          if (mode) onMatch({ ...match, mode, target: '' });
        }}
      >
        <SelectTrigger className="w-36 text-[13px] @max-[30rem]/route:flex-1" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {matchModes.map(([mode, korean, english]) => (
            <SelectItem key={mode} value={mode}>
              {ko ? korean : english}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="min-w-0 flex-1 text-xs leading-5 text-muted-foreground @max-[30rem]/route:basis-full">
        {match.mode === 'sequential' &&
          (size && size === groupSize(receiver) ? (
            <span className="font-mono wrap-anywhere">
              {caller.startDn} → {receiver.startDn}
              {size > 1 && (
                <>
                  {size === 2 ? '  ·  ' : '  …  '}
                  {caller.endDn} → {receiver.endDn}
                </>
              )}
            </span>
          ) : ko ? (
            '같은 순번의 단말끼리 연결합니다.'
          ) : (
            'Pair lines by their position in each group.'
          ))}
        {match.mode === 'random' && (ko ? '대기 중인 착신 단말을 무작위로 선택합니다.' : 'Choose a random idle receiver.')}
        {match.mode === 'roundRobin' &&
          (ko ? '대기 중인 착신 단말을 차례로 선택합니다.' : 'Cycle through idle receivers in order.')}
        {match.mode === 'csv' && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button type="button" variant="outline" disabled={disabled} className="text-xs text-foreground">
                <TableProperties aria-hidden />
                {match.pairs?.length
                  ? ko
                    ? `${pairCount}쌍 편집`
                    : `Edit pairs (${pairCount})`
                  : ko
                    ? '번호 쌍 입력'
                    : 'Add pairs'}
              </Button>
            </DialogTrigger>
            <DialogContent className={dialog}>
              <PairEditor
                caller={caller}
                receiver={receiver}
                pairs={match.pairs}
                disabled={disabled}
                onApply={(pairs) => {
                  onMatch({ ...match, pairs });
                  setOpen(false);
                }}
              />
            </DialogContent>
          </Dialog>
        )}
      </div>
    </div>
  );
}

export function GroupRoute({
  caller,
  receiver,
  match,
  profile,
  profiles,
  onProfile,
  onCaller,
  onReceiver,
  onMatch,
  registrationOnly,
  disabled,
}: GroupRouteProps) {
  const ko = useI18n().locale === 'ko';
  const listen = !registrationOnly && match.mode === 'listen';
  const route = match.mode === 'pilot' ? 'queue' : matchModes.some(([mode]) => mode === match.mode) ? 'sequential' : match.mode;
  return (
    <div className="@container/route grid min-w-0 gap-4">
      {!registrationOnly && (
        <div role="group" aria-label={ko ? '분배 방식' : 'Routing'} className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 @min-[26rem]/route:grid-cols-4">
          {([
            ['queue', ko ? '큐 분배' : 'ACD queue'],
            ['sequential', ko ? '내선 직통' : 'Direct DN'],
            ['listen', ko ? 'UAS 단독' : 'UAS only'],
            ['external', ko ? 'UAC 단독' : 'UAC only'],
          ] as const).map(([mode, label]) => (
            <Button key={mode} type="button" variant="ghost" size="sm" disabled={disabled} aria-pressed={route === mode}
              className="px-1 text-xs text-muted-foreground aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-xs"
              onClick={() => { if (route !== mode) onMatch({ ...match, mode, target: '' }); }}>
              {label}
            </Button>
          ))}
        </div>
      )}
      <div
        className={cn(
          'grid min-w-0 grid-cols-1 gap-x-1.5 gap-y-1',
          registrationOnly || listen
            ? '@min-[30rem]/route:grid-cols-[minmax(0,1fr)_10%_minmax(0,1fr)]'
            : '@min-[30rem]/route:grid-cols-[minmax(0,1fr)_5%_minmax(0,0.8fr)_5%_minmax(0,1fr)]',
        )}
      >
        {!listen && <>
          <GroupTile role={registrationOnly ? 'register' : 'caller'} group={caller} onChange={onCaller} disabled={disabled} />
          {connector}
        </>}
        <PbxSelector profile={profile} profiles={profiles} onProfile={onProfile} disabled={disabled} />
        {!registrationOnly && (
          <>
            {connector}
            {match.mode === 'external' ? (
              <Target match={match} onMatch={onMatch} disabled={disabled} />
            ) : (
              <GroupTile role="receiver" group={receiver} onChange={onReceiver} disabled={disabled} />
            )}
          </>
        )}
      </div>
      {!registrationOnly && !listen && (
        <Matching caller={caller} receiver={receiver} match={match} onMatch={onMatch} disabled={disabled} />
      )}
    </div>
  );
}
