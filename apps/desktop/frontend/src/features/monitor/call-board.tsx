import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ListTree, Logs, Phone, Search, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { formatTime } from '@/features/execution/components/execution-timeline-model';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import type { ActionLog, InstanceExecutionState } from '@/features/execution/types/execution';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { usePhone } from '@/features/phone/phone-session';
import { registrationMessages } from '@/features/phone/registration-messages';
import { useWorkspacePanelActions } from '@/layouts/store/workspace-panel-store';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { callBoardMessages } from './call-board-messages';
import { buildBoard, type BoardRow } from './call-board-model';
import { observeCalls, observeRegistrations } from './call-board-signals';

const pageSize = 20;
const selectClass = 'h-8 w-auto max-w-48 flex-1 bg-card px-2 text-xs @min-[46rem]/monitor:flex-none';
const success = 'text-[var(--flow-success-text)]';
const accent = 'text-[var(--accent-text)]';

interface BoardProps {
  streams: ActionLog[][];
  instances: Record<string, InstanceExecutionState>;
  logs: ActionLog[];
  scenarioId: string | null;
  runId?: string;
  running: boolean;
  finishedAt?: number;
  emptyState?: React.ReactNode;
}

function useBoard({ streams, instances, logs, scenarioId, runId, running, finishedAt }: BoardProps) {
  const lines = usePhone((s) => s.lines);
  const registrars = usePhone((s) => s.registrars);
  const profile = usePhone((s) => s.profile);
  const tracks = useExecutionStore((s) => s.rtpTraffic);
  const quality = useExecutionStore((s) => s.rtpByCall);
  const [now, setNow] = useState(Date.now);
  const [registers, dialogs = registers] = streams;
  const bindings = useMemo(() => observeRegistrations(registers), [registers]);
  const { calls, traceIds } = useMemo(() => observeCalls(dialogs), [dialogs]);
  let observedAt = finishedAt ?? -Infinity;
  let expires = false;
  if (running) {
    for (const binding of bindings) {
      if (binding.status !== 'registered' || binding.expiresAt == null) continue;
      if (binding.expiresAt > now) expires = true;
      else observedAt = Math.max(observedAt, binding.expiresAt);
    }
  }
  const rows = useMemo(() => buildBoard({
    bindings, calls, traceIds, instances, logs, lines, registrars, scenarioId, runId, running, now: observedAt, tracks, quality,
    profileEndpoint: profile && `${profile.host}:${profile.port}`,
  }), [bindings, calls, traceIds, instances, logs, lines, registrars, scenarioId, runId, running, observedAt, tracks, quality, profile]);
  const ticking = expires || (running && rows.some((row) => row.answeredAt != null && (inCall(row) || row.phase === 'answered')));
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return { rows, now };
}

function inCall(row: BoardRow) {
  return row.phase === 'connected' || row.phase === 'held';
}

function idle(row: BoardRow, running: boolean) {
  return running && (row.phase === 'idle' || ((row.phase === 'ended' || row.phase === 'cancelled') && row.registration === 'registered'));
}

function duration(row: BoardRow, now: number) {
  const end = inCall(row) || row.phase === 'answered' ? now : row.endedAt;
  if (row.answeredAt == null || end == null || end < row.answeredAt) return '—';
  const seconds = Math.floor((end - row.answeredAt) / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function pbxOptions(rows: BoardRow[]) {
  const endpoints = new Set<string>();
  for (const row of rows) {
    for (const route of row.routes) {
      if (route.endpoint) endpoints.add(redactSip(route.endpoint));
    }
    if (row.callEndpoint) endpoints.add(redactSip(row.callEndpoint));
  }
  return [...endpoints].sort();
}

function hasRtpIssue(row: BoardRow) {
  return row.issues.some(({ kind }) => kind === 'missingRx' || kind === 'stalledRx' ||
    kind === 'digitalSilence' || kind === 'lowMos' || kind === 'payload');
}

function matchesLine(row: BoardRow, pbx: string, query: string) {
  if (pbx && (!row.callEndpoint || redactSip(row.callEndpoint) !== pbx) &&
    !row.routes.some((route) => redactSip(route.endpoint) === pbx)) return false;
  if (!query) return true;
  const contains = (text?: string) => !!text && redactSip(text).toLowerCase().includes(query);
  return contains(row.dn) || contains(row.peer) || contains(row.callId) || contains(row.callEndpoint) ||
    row.routes.some((route) => contains(route.endpoint) || contains(route.callId));
}

function matchesStatus(row: BoardRow, status: string, running: boolean) {
  if (status === 'issues') return row.issues.length > 0;
  if (status === 'inCall') return inCall(row);
  if (status === 'idle') return idle(row, running);
  if (status === 'media') return !!(row.track || row.point);
  if (status === 'rtpIssues') return hasRtpIssue(row);
  if (status === 'registration' || status === 'expired') return row.issues.some(({ kind }) => kind === status);
  if (status === 'failed') return row.phase === 'failed';
  return row.phase === status || row.registration === status;
}

function RouteCell({ row }: { row: BoardRow }) {
  const { locale } = useI18n();
  const copy = callBoardMessages[locale];
  const registration = registrationMessages[locale];
  const routes = row.routes.filter((route) => route.endpoint);
  const via = row.callEndpoint && !routes.some((route) => route.endpoint === row.callEndpoint && (route.active || !route.role));
  return <td className="max-w-52 text-xs">
    {routes.map((route, index) => {
      const name = route.independent ? (route.role === 'secondary' ? 'PBX 2' : 'PBX 1') : route.role === 'secondary' ? 'DR' : route.role === 'primary' ? copy.primary : '';
      const status = route.status === 'standby' ? copy.standby : registration[route.status];
      const endpoint = redactSip(route.endpoint);
      return <div key={index} className={cn('truncate', route.status === 'failed' && 'text-destructive')}
        title={`${endpoint} · ${status}`}>
        {name && <span className={cn('font-medium', route.active && success)}>{route.active && `${copy.active} `}{name} · </span>}
        <span className="font-mono">{endpoint}</span>
        {route.role && !route.active && <span> · {status}</span>}
      </div>;
    })}
    {via && <div className="truncate font-mono" title={redactSip(row.callEndpoint!)}>
      {!!routes.length && <span className="font-sans text-muted-foreground">{copy.via} · </span>}{redactSip(row.callEndpoint!)}
    </div>}
    {!routes.length && !via && '—'}
  </td>;
}

type OpenLogs = (id?: string) => void;

function LineRow({ row, now, openLogs }: { row: BoardRow; now: number; openLogs: OpenLogs }) {
  const { locale, messages: { consoleInspector } } = useI18n();
  const copy = callBoardMessages[locale];
  const reg = registrationMessages[locale];
  const { showExecutionTimeline } = useWorkspacePanelActions();
  const { dn, phase, registration, point, track, trace } = row;
  const issue = registration === 'failed' && row.issues.find((item) => item.kind === 'registration');
  const callFailure = row.issues.find((item) => item.kind === 'failed');
  let rxProblem: string | undefined;
  for (const { kind } of row.issues) {
    if (kind === 'missingRx' || kind === 'stalledRx' || kind === 'digitalSilence') rxProblem = consoleInspector.rtp[kind];
  }
  const inspect = () => trace ? showExecutionTimeline(trace) : openLogs(row.callId);
  const logsLabel = formatMessage(copy.logs, { dn });
  const title = trace ? formatMessage(consoleInspector.timelineLink, { callId: redactSip(trace) }) : logsLabel;
  const tone = inCall(row) ? success : phase === 'failed' ? 'text-destructive' : accent;
  const rxInactive = track && !track.final && phase !== 'ended' && (
    !track.rxEnabled || track.media?.rxEnabled === false ? consoleInspector.rtp.pausedRx :
      !track.rxActive ? consoleInspector.rtp.notReading : null
  );
  return (
    <tr onClick={inspect} className="group cursor-pointer hover:bg-muted/60 focus-within:bg-muted/60">
      <th className="sticky left-0 max-w-36 bg-card pr-2 pl-3 text-left group-hover:bg-muted group-focus-within:bg-muted" scope="row">
        <Button type="button" variant="link" size="custom" title={title} aria-label={formatMessage(copy.inspect, { dn })} aria-haspopup={trace ? 'dialog' : undefined}
          className="flex h-8 max-w-full items-center gap-1.5 rounded px-1 font-mono text-[length:inherit] font-semibold focus-visible:outline-2 focus-visible:outline-ring">
          {row.issues.length > 0 ? <TriangleAlert className="size-3.5 shrink-0 text-destructive" aria-hidden />
            : trace && <ListTree className="size-3.5 shrink-0" aria-hidden />}
          <span className="truncate">{dn}</span>
        </Button>
      </th>
      <td className="max-w-32 truncate font-mono" title={row.peer}>{row.peer || '—'}</td>
      <RouteCell row={row} />
      <td className="whitespace-nowrap">
        {phase && <div className={cn('font-medium', phase === 'idle' || phase === 'ended' ? 'text-muted-foreground' : tone)}>
          {copy[phase]}{callFailure?.code && ` · ${callFailure.code}`}
        </div>}
        {registration && <div className={cn('text-xs', registration === 'registered' ? success :
          registration === 'failed' || registration === 'expired' ? 'text-destructive' : 'text-muted-foreground')}>
          {reg[registration]}{issue && issue.code && ` · ${issue.code}`}
        </div>}
        {!registration && !phase && '—'}
      </td>
      <td className="font-mono text-xs">{duration(row, now)}</td>
      <td className="font-mono text-xs" title={track && formatTime(track.timestamp)}>
        {track ? <>
          <div className="whitespace-nowrap">TX {track.sent}</div>
          <div className={cn('whitespace-nowrap', rxProblem && 'font-semibold text-destructive')}>
            RX {track.received || (track.monitored && (track.final || (track.rxEnabled && track.rxActive && !rxInactive))) ? track.received : '—'}
            {rxProblem && <span className="ml-1 font-sans">{rxProblem}</span>}
            {rxInactive && <span className="ml-1 font-sans text-muted-foreground">{rxInactive}</span>}
          </div>
        </> : '—'}
      </td>
      <td className="whitespace-nowrap text-xs" title={point && formatTime(point.at)}>
        <div className={cn('font-mono font-semibold', row.issues.some(({ kind }) => kind === 'lowMos') && 'text-destructive')}>{point?.mos?.toFixed(2) ?? '—'}</div>
        {point && <div className="text-muted-foreground">
          {point.lossPercent == null ? '—' : `${point.lossPercent.toFixed(2)}%`} · {point.jitterMs == null ? '—' : `${point.jitterMs.toFixed(2)} ms`}
        </div>}
      </td>
      <td className="pr-3 text-right">
        <Button type="button" variant="ghost" size="icon-sm" title={logsLabel} aria-label={logsLabel}
          onClick={(event) => { event.stopPropagation(); openLogs(row.callId); }}><Logs aria-hidden /></Button>
      </td>
    </tr>
  );
}

function Findings({ rows, openLogs }: { rows: BoardRow[]; openLogs: OpenLogs }) {
  const { locale, messages: { consoleInspector: { rtp } } } = useI18n();
  const { showExecutionTimeline } = useWorkspacePanelActions();
  const copy = callBoardMessages[locale];
  if (!rows.some((row) => row.issues.length)) return null;
  return (
    <section aria-label={copy.issues} className="flex items-start gap-2 border-t bg-[var(--flow-failure-bg)] px-3 py-1.5 text-xs">
      <h3 className="flex shrink-0 items-center gap-1.5 py-1.5 font-semibold text-destructive">
        <TriangleAlert aria-hidden className="size-3.5" /><span className="@max-[30rem]/monitor:sr-only">{copy.issues}</span>
      </h3>
      <ul className="max-h-21 min-w-0 flex-1 overflow-auto">
        {rows.map((row) => row.issues.map((issue, index) => <li key={`${row.key}:${index}`}>
          <Button type="button" variant="ghost" size="custom" className="flex w-full flex-wrap items-center justify-start gap-x-2 gap-y-0 rounded px-1 py-1.5 text-left text-xs font-normal whitespace-normal hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            aria-haspopup={issue.trace ? 'dialog' : undefined}
            onClick={() => issue.trace ? showExecutionTimeline(issue.trace) : openLogs(issue.callId)}>
            <strong className="max-w-40 truncate font-mono">{row.dn}</strong>
            <span className="font-medium">
              {issue.kind === 'missingRx' || issue.kind === 'stalledRx' || issue.kind === 'digitalSilence' ? rtp[issue.kind] : copy[issue.kind]}
              {issue.code != null && ` · ${issue.kind === 'registration' ? 'REGISTER ' : ''}${issue.code}`}
            </span>
            {issue.endpoint && <span className="max-w-52 truncate font-mono">{redactSip(issue.endpoint)}</span>}
            {issue.at != null && <time className="ml-auto font-mono text-muted-foreground">{formatTime(issue.at)}</time>}
            {issue.trace ? <ListTree aria-hidden className="size-3.5" /> : <Logs aria-hidden className="size-3.5" />}
          </Button>
        </li>))}
      </ul>
    </section>
  );
}

export function CallBoard(props: BoardProps) {
  const { locale, messages: { consoleInspector, monitor } } = useI18n();
  const copy = callBoardMessages[locale];
  const reg = registrationMessages[locale];
  const { showExecutionLog } = useWorkspacePanelActions();
  const { rows, now } = useBoard(props);
  const { runId, running } = props;
  const [search, setSearch] = useState('');
  const [pbx, setPbx] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const query = search.trim().toLowerCase();
  const options = useMemo(() => pbxOptions(rows), [rows]);
  const scope = useMemo(() => pbx || query ? rows.filter((row) => matchesLine(row, pbx, query)) : rows, [rows, pbx, query]);
  const filtered = useMemo(() => status ? scope.filter((row) => matchesStatus(row, status, running)) : scope, [scope, status, running]);
  const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const current = Math.min(page, last);
  const start = current * pageSize;
  const visible = filtered.length > pageSize ? filtered.slice(start, start + pageSize) : filtered;
  const openLogs = (sipCallId?: string) => runId ? openRunLog({ runId, sipCallId }) : showExecutionLog();
  const counts = useMemo(() => {
    const result = { registered: 0, observed: 0, inCall: 0, idle: 0, issues: 0, media: 0, rtpIssues: 0 };
    for (const row of scope) {
      if (row.registration) result.observed++;
      if (row.registration === 'registered') result.registered++;
      if (inCall(row)) result.inCall++;
      if (idle(row, running)) result.idle++;
      if (row.issues.length) result.issues++;
      if (row.track || row.point) result.media++;
      if (hasRtpIssue(row)) result.rtpIssues++;
    }
    return result;
  }, [scope, running]);
  if (!rows.length && props.emptyState) return props.emptyState;
  const summaries = [
    ['', copy.lines, scope.length],
    ['registered', reg.registered, counts.observed ? `${counts.registered}/${counts.observed}` : '—'],
    ['inCall', copy.inCall, counts.inCall],
    ['idle', copy.idle, counts.idle],
    ['rtpIssues', copy.rtpIssues, counts.media ? counts.rtpIssues : '—'],
    ['issues', copy.issues, counts.issues],
  ] as const;
  const statuses = ['incoming', 'dialing', 'ringing', 'answered', 'connected', 'held', 'ended', 'cancelled', 'failed', 'registration', 'expired', 'media'] as const;
  return (
    <section className="operator-panel min-w-0 overflow-hidden" aria-label={copy.title}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 @min-[42rem]/monitor:px-4">
        <div className="flex items-center gap-2.5">
          <h2 className="operator-section-title flex items-center gap-2"><Phone className="size-4 text-[var(--accent-text)]" aria-hidden />{copy.title}</h2>
          {(running || rows.length > 0) && <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', running ? success : 'text-muted-foreground')}>
            {running && <span aria-hidden className="size-1.5 rounded-full bg-current" />}
            {running ? consoleInspector.rtp.live : copy.snapshot}
          </span>}
        </div>
        {!!rows.length && <div className="flex min-w-0 flex-1 flex-wrap justify-end gap-1.5 @max-[46rem]/monitor:basis-full">
          <div className="relative w-full @min-[34rem]/monitor:w-56">
            <Search aria-hidden className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
            <Input type="search" className="h-8 pl-8 text-[13px] shadow-none md:text-[13px]" aria-label={copy.search} placeholder={copy.search} value={search}
              autoComplete="off" spellCheck={false} onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
          </div>
          <SelectField className={selectClass} aria-label="PBX" value={pbx}
            onValueChange={(value) => { setPbx(value); setPage(0); }}>
            <SelectOption value="">{copy.allPbx}</SelectOption>
            {pbx && !options.includes(pbx) && <SelectOption value={pbx}>{redactSip(pbx)}</SelectOption>}
            {options.map((option) => <SelectOption key={option} value={option}>{redactSip(option)}</SelectOption>)}
          </SelectField>
          <SelectField className={selectClass} aria-label={copy.status} value={status}
            onValueChange={(value) => { setStatus(value); setPage(0); }}>
            {summaries.map(([value, label]) => <SelectOption key={value} value={value}>{value ? label : copy.allStatuses}</SelectOption>)}
            {statuses.map((value) => <SelectOption key={value} value={value}>{copy[value]}</SelectOption>)}
            <SelectOption value="pending">{reg.pending}</SelectOption><SelectOption value="removed">{reg.removed}</SelectOption>
          </SelectField>
        </div>}
      </div>
      {!rows.length ? <p className="border-t px-4 py-3 text-muted-foreground">{props.running ? copy.waiting : copy.empty}</p> : <>
        <div className="flex flex-wrap items-center gap-1 px-3 pb-2.5 text-xs">
          {summaries.map(([value, label, count]) => <Button key={value} type="button" variant="ghost" size="sm" aria-pressed={status === value}
            onClick={() => { setStatus(status === value ? '' : value); setPage(0); }}
            className={cn('border border-transparent px-2 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-primary/25 aria-pressed:bg-accent has-[>svg]:px-2',
              (value === 'issues' || value === 'rtpIssues') && counts[value] > 0
                ? 'text-destructive' : 'text-muted-foreground aria-pressed:text-[var(--accent-text)]')}>
            {value === 'issues' && counts.issues > 0 && <TriangleAlert aria-hidden className="size-3.5" />}
            {label} <strong className="text-sm font-semibold tabular-nums">{count}</strong>
          </Button>)}
          {(pbx || status || search) && <Button size="xs" variant="ghost" type="button" className="ml-auto"
            onClick={() => { setPbx(''); setStatus(''); setSearch(''); setPage(0); }}>{consoleInspector.reset}</Button>}
        </div>
        {!visible.length ? <p role="status" className="border-t p-4 text-muted-foreground">{copy.noMatch}</p> : <>
          <Findings rows={visible} openLogs={openLogs} />
          <div key={current} className="max-h-[min(44vh,25rem)] scroll-pt-14 overflow-auto border-t">
            <table className="w-full min-w-[47rem] text-left" aria-label={copy.title}>
              <thead className="sticky top-0 z-10 bg-muted text-xs text-muted-foreground [&_th]:py-1.5 [&_th]:font-semibold">
                <tr>
                  <th scope="col" className="sticky left-0 bg-muted pl-4">DN</th><th scope="col">{copy.peer}</th><th scope="col">PBX</th>
                  <th scope="col">{copy.status}</th><th scope="col">{copy.duration}</th><th scope="col" title={consoleInspector.rtp.trafficHint}>RTP</th>
                  <th scope="col" title={consoleInspector.rtp.hint}>{consoleInspector.rtp.mos}<div className="font-normal">{consoleInspector.rtp.loss} · {consoleInspector.rtp.jitter}</div></th>
                  <th scope="col" className="pr-4 text-right">{monitor.logs}</th>
                </tr>
              </thead>
              <tbody className="divide-y [&_td]:py-1.5 [&_td]:pr-3">
                {visible.map((row) => <LineRow key={row.key} row={row} now={now} openLogs={openLogs} />)}
              </tbody>
            </table>
          </div>
        </>}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
          <span>{copy.scope}</span>
          <div className="ml-auto flex items-center gap-1.5">
            {last > 0 && <Button type="button" size="icon-xs" variant="ghost" disabled={!current} aria-label={copy.previous} onClick={() => setPage(current - 1)}><ChevronLeft aria-hidden /></Button>}
            {last > 0 ? `${start + 1}–${start + visible.length} / ${filtered.length}` : formatMessage(monitor.observed, { count: filtered.length })}
            {last > 0 && <Button type="button" size="icon-xs" variant="ghost" disabled={current === last} aria-label={copy.next} onClick={() => setPage(current + 1)}><ChevronRight aria-hidden /></Button>}
          </div>
        </footer>
      </>}
    </section>
  );
}
