import { useMutation } from '@tanstack/react-query';
import { PhoneIncoming, PhoneOutgoing, Play, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import type { PoolLoadSample } from '@/features/execution/components/pool-load-monitor';
import { poolLoadCopy } from '@/features/execution/components/pool-load-messages';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { trafficKey } from '@/features/execution/lib/rtp-traffic';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { cn } from '@/lib/utils';
import { EvidenceLinks, type Incident } from './incidents';
import type { DeskGroup, GroupRegistrations, ShowTrace } from './live-desk-model';
import { RoleControl } from './pool-roles';
import type { LiveSnapshot } from './use-live-desk';

type Row = { group: DeskGroup; counts: GroupRegistrations; sample?: PoolLoadSample };
type Props = {
  state: LiveSnapshot;
  groups: DeskGroup[];
  incidents: Incident[];
  registrationOnly?: boolean;
  running: boolean;
  active: boolean;
  requested: ReadonlyMap<string, PoolLoadSample>;
  onControl: (id: string, action: string, value: number) => Promise<void>;
  onTrace: ShowTrace;
  onIssues: () => void;
};

function RegistrationMeter({ row, onTrace, compact }: { row: Row; onTrace: ShowTrace; compact?: boolean }) {
  const { locale } = useI18n();
  const { group: { id, startDn, endDn }, counts } = row;
  const label = startDn === endDn ? startDn : `${startDn}–${endDn}`;
  const { rejection } = counts;
  return (
    <div className="grid min-w-0 content-center gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {!compact && <strong className="font-mono text-sm">{label}</strong>}
        <span className="text-muted-foreground">REGISTER 2xx</span>
        <span className="ml-auto font-mono font-semibold">{counts.confirmed} / {counts.total}</span>
      </div>
      <Progress
        aria-label={`REGISTER · ${label}`}
        value={counts.confirmed}
        max={counts.total}
        className="h-1.5 bg-secondary"
        indicatorClassName="bg-[var(--flow-success)]"
      />
      {rejection && (
        <div className="flex flex-wrap items-center gap-1 text-destructive">
          <TriangleAlert className="size-3.5" aria-hidden />
          {locale === 'ko' ? '등록 실패' : 'Registration failed'} {counts.failed} · {redactSip(rejection.dn)} · {rejection.code || redactSip(rejection.reason)}
          {rejection.callId && <EvidenceLinks instanceId={id} callId={rejection.callId} registration onTrace={onTrace} />}
        </div>
      )}
    </div>
  );
}

function Activity({ rows, onFailure }: { rows: Row[]; onFailure: () => void }) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const incoming = rows[0].group.role === 'uas';
  function sum(read: (row: Row) => number | null | undefined) {
    let total = 0;
    for (const row of rows) {
      const n = read(row);
      if (n == null || !Number.isFinite(n)) return '—';
      total += n;
    }
    return total.toLocaleString(locale, { maximumFractionDigits: 1 });
  }
  const failed = sum(({ sample }) => sample && sample.failed + (sample.timedOut ?? 0));
  const values = [
    [incoming ? (ko ? '수신' : 'Accepted') : (ko ? '발신 시작' : 'Started'), sum(r => r.sample?.started),
      incoming ? undefined : sum(r => r.sample?.planned ?? r.group.maxCall)],
    ...(incoming ? [] : [['CPS', sum(r => r.sample?.cps), sum(r => r.sample?.targetCps ?? r.group.cps)]]),
    [ko ? '진행 중' : 'Active', sum(r => r.sample?.active),
      sum(r => incoming ? r.counts.total : r.sample?.targetConcurrency ?? r.group.concurrencyCall)],
    [ko ? '성공' : 'Succeeded', sum(r => r.sample?.succeeded)],
  ];
  return (
    <dl className="flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-1.5">
      {values.map(([label, value, target]) => (
        <div key={label} className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-mono font-semibold">
            {value}{target && <span className="font-normal text-muted-foreground"> / {target}</span>}
          </dd>
        </div>
      ))}
      <div className="flex items-baseline gap-1.5">
        <dt className="text-muted-foreground">{ko ? '실패·시간 초과' : 'Failed / timeout'}</dt>
        <dd className="font-mono font-semibold">
          {failed === '0' || failed === '—' ? failed : (
            <Button type="button" size="custom" variant="link" className="text-xs font-bold text-destructive underline"
              aria-label={`${ko ? '실패 원인 보기' : 'Inspect failure'} · ${failed}`} onClick={onFailure}>{failed}</Button>
          )}
        </dd>
      </div>
    </dl>
  );
}

function PairedReceiver({ id, observed }: { id: string; observed: LiveSnapshot['observed'] }) {
  const { locale } = useI18n();
  let received = 0, answered = 0, failed = 0;
  for (const call of observed.values()) {
    if (call.instanceId !== id || call.invite?.direction !== 'received') continue;
    received++;
    if (call.answeredAt != null) answered++;
    if (call.phase === 'failed') failed++;
  }
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <span className="text-muted-foreground">{locale === 'ko' ? '최근 SIP' : 'Recent SIP'}</span>
      <span>INVITE RX <strong>{received}</strong></span>
      <span>{poolLoadCopy[locale].answered} <strong>{answered}</strong></span>
      <span className={failed ? 'text-destructive' : undefined}>
        {poolLoadCopy[locale].labels.failed} <strong>{failed}</strong>
      </span>
    </div>
  );
}

function Steps({ group, progress }: { group: DeskGroup; progress: LiveSnapshot['progress'] }) {
  const ko = useI18n().locale === 'ko';
  if (!group.steps?.length) return null;
  return (
    <ol aria-label={ko ? '단계별 진행 상황' : 'Step progress'} className="flex flex-wrap gap-1.5 text-[11px]">
      {group.steps.map(({ id, label }) => {
        const counts = progress[id];
        return (
          <li key={id} className={cn('flex min-w-0 flex-wrap items-center gap-x-2 rounded-md bg-muted px-2 py-1',
            counts?.failed ? 'bg-[var(--flow-failure-bg)]' : counts?.active && 'bg-accent')}>
            <span className="truncate font-medium">{redactSip(label)}</span>
            {counts && <>
              <span className="text-muted-foreground">{ko ? '처리' : 'Processed'} {counts.processed}</span>
              {counts.active > 0 && <span className="text-[var(--accent-text)]">{ko ? '진행 중' : 'Active'} {counts.active}</span>}
              {counts.failed > 0 && <strong className="text-destructive">{ko ? '실패' : 'Failed'} {counts.failed}</strong>}
            </>}
          </li>
        );
      })}
    </ol>
  );
}

export function GroupOverview({
  state, groups, incidents, registrationOnly, running, active, requested, onControl, onTrace, onIssues,
}: Props) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const text = poolLoadCopy[locale];
  const bulk = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(ids.map(id => onControl(id, 'resume', 0)));
      const errors = new Map<string, string>();
      results.forEach((result, i) => {
        if (result.status === 'rejected') {
          const cause = result.reason;
          errors.set(ids[i], redactSip(cause instanceof Error ? cause.message : String(cause)));
        }
      });
      return errors;
    },
  }, queryClient);
  const rows: Row[] = [];
  const byRole: Record<'uac' | 'uas', Row[]> = { uac: [], uas: [] };
  const ready: string[] = [];
  let awaiting = false;
  for (const group of groups) {
    const registration = state.groupRegistrations.get(group.id);
    if (!registration) continue;
    const sample = state.history.get(group.id)?.at(-1);
    const row = { group, counts: registration, sample };
    rows.push(row);
    if (!group.role || group.managedReceiver || registrationOnly) continue;
    byRole[group.role].push(row);
    if (group.role !== 'uac' || group.manual === false || requested.has(group.id)) continue;
    if (!sample) awaiting = true;
    else if (sample.paused && !sample.started && !sample.draining && !sample.final && sample.notStarted !== 0)
      ready.push(group.id);
  }
  if (!byRole.uac.length && !byRole.uas.length) return (
    <div className="operator-panel grid gap-3 p-4 text-xs @min-[40rem]/desk:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]">
      {rows.map(row => <RegistrationMeter key={row.group.id} row={row} onTrace={onTrace} />)}
    </div>
  );
  const latest = new Map<string, Incident>();
  for (const item of incidents)
    if (item.kind === 'call' && !latest.has(item.instanceId)) latest.set(item.instanceId, item);
  return (
    <section aria-label={ko ? '그룹별 현황' : 'Group overview'} className="operator-panel divide-y overflow-hidden text-xs">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <h2 className="operator-section-title">{ko ? '그룹별 현황' : 'Group overview'}</h2>
        <span className="mr-auto text-muted-foreground">
          {running && !state.started
            ? (ko ? '전체 DN 등록 후 통화를 시작할 수 있습니다.' : 'Calls can start after all groups register.')
            : byRole.uac.length
              ? (ko ? '실제 / 목표 · CPS는 초당 발신 시작 수입니다.' : 'Actual / target · CPS counts starts per second.')
              : (ko ? '진행 중인 통화 / 수신 가능한 DN 수' : 'Active calls / configured DNs')}
        </span>
        {running && (awaiting || ready.length > 0 || bulk.isPending) && (
          <Button type="button" size="sm" disabled={!active || awaiting || !ready.length || bulk.isPending}
            onClick={() => bulk.mutate(ready)}>
            <Play aria-hidden />
            {ko ? '준비된 UAC 발신 시작' : 'Start ready UACs'}
            {active && !awaiting && !bulk.isPending && <span className="font-mono">{ready.length}</span>}
          </Button>
        )}
      </div>
      {(['uac', 'uas'] as const).map(role => {
        const subset = byRole[role];
        if (subset.length < 2) return null;
        const title = `${role.toUpperCase()} ${ko ? '합계' : 'totals'}`;
        return (
          <section key={role} aria-label={title} className="flex flex-wrap items-center gap-x-5 gap-y-2 bg-muted/60 px-4 py-2">
            <strong>{title} · {subset.length}</strong>
            <Activity rows={subset} onFailure={onIssues} />
          </section>
        );
      })}
      {rows.map(row => {
        const { group, sample } = row;
        const { id, startDn, endDn, role } = group;
        const incoming = role === 'uas';
        const Icon = incoming ? PhoneIncoming : PhoneOutgoing;
        const range = startDn === endDn ? startDn : `${startDn}–${endDn}`;
        const error = !requested.has(id) && bulk.data?.get(id);
        const incident = latest.get(id);
        const callId = sample?.lastFailedCallId || incident?.callId;
        const phase = state.registrationStates.get(id)?.newState;
        const starting = sample?.paused && requested.get(id) === sample;
        return (
          <section key={id} aria-label={`${role?.toUpperCase() ?? 'DN'} ${range}`} className="grid min-w-0 gap-2.5 px-4 py-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {role && (
                <Badge variant="secondary" className={incoming ? 'bg-[var(--flow-command)] text-[var(--flow-command-ink)]' : 'bg-[var(--flow-phone)] text-[var(--flow-phone-ink)]'}>
                  <Icon aria-hidden className="size-3.5" />{role.toUpperCase()}
                </Badge>
              )}
              <strong className="font-mono text-sm wrap-anywhere">{range}{group.destination && ` → ${redactSip(group.destination)}`}</strong>
              {group.label && <span className="max-w-60 truncate font-medium" title={redactSip(group.label)}>{redactSip(group.label)}</span>}
              {role && !group.managedReceiver && group.manual != null && !sample?.started && running && (
                <span className="text-muted-foreground">{group.manual ? (ko ? '수동 시작' : 'Manual') : (ko ? '자동 시작' : 'Automatic')}</span>
              )}
              {phase === 'failed' ? (
                <Badge variant="outline" className="text-destructive">{ko ? '등록 실패' : 'Registration failed'}</Badge>
              ) : group.managedReceiver ? (
                <Badge variant="secondary">{ko ? '발신 그룹과 연동' : 'Paired with UAC'}</Badge>
              ) : !sample && (!running || phase === 'completed') ? (
                <Badge variant="secondary">
                  {phase === 'completed' ? (ko ? '등록 완료' : 'Registered') : (ko ? '미시작' : 'Not started')}
                </Badge>
              ) : role && (
                <fieldset className="flex min-w-0 grow basis-64 flex-wrap items-center gap-2" disabled={starting} aria-busy={starting}>
                  <RoleControl compact group={group} sample={sample} active={active} onControl={onControl} />
                </fieldset>
              )}
            </div>
            <div className="grid min-w-0 items-center gap-x-6 gap-y-2 @min-[46rem]/desk:grid-cols-[minmax(13rem,1fr)_3fr]">
              <RegistrationMeter row={row} compact onTrace={onTrace} />
              {group.managedReceiver ? (
                <PairedReceiver id={id} observed={state.observed} />
              ) : role && (
                <Activity rows={[row]} onFailure={() => sample?.lastFailedCallId
                  ? onTrace(sample.lastFailedCallId, false, { instanceId: id })
                  : onIssues()} />
              )}
            </div>
            <Steps group={group} progress={state.progress} />
            {(callId || !!sample?.oneWay) && (
              <div className="flex flex-wrap items-center gap-1.5 text-destructive">
                {!!sample?.oneWay && <strong>{text.labels.oneWay} {sample.oneWay}</strong>}
                {callId && <>
                  <strong>{sample?.lastFailedCallId ? text.lastFailed : (ko ? '최근 이상' : 'Latest issue')}</strong>
                  <span className="max-w-60 truncate font-mono" title={redactSip(callId)}>{redactSip(callId)}</span>
                  <EvidenceLinks instanceId={id} callId={callId} track={state.tracks[trafficKey(id, callId)]}
                    hasQuality={state.quality[`:${callId}`]?.some(point => point.instanceId === id)} onTrace={onTrace} />
                </>}
              </div>
            )}
            {error && <p role="alert" className="wrap-anywhere text-destructive">{ko ? '발신 시작 실패' : 'Start failed'} · {error}</p>}
          </section>
        );
      })}
    </section>
  );
}
