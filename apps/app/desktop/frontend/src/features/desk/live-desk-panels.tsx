import { useMemo, useState } from 'react';
import { ArrowUpRight, Cpu, Logs, Search, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ConsoleLogEntry, matchesLog } from '@/features/execution/components/console-log-entry';
import { SipTimeline } from '@/features/execution/components/execution-timeline';
import { getEffectiveCallId } from '@/features/execution/components/execution-timeline-model';
import { FailureDiagnosis } from '@/features/execution/components/failure-diagnosis';
import { poolLoadCopy } from '@/features/execution/components/pool-load-messages';
import { redactSip } from '@/features/execution/lib/redact-sip';
import type { ActionLog } from '@/features/execution/types/execution';
import { RunLogCallLink } from '@/features/logs/components/run-log-call-link';
import { summarizeTraffic } from '@/features/execution/components/sip-traffic-model';
import { SignalDistribution, TrafficSummary } from '@/features/execution/components/sip-traffic';
import { EvidenceLinks, IncidentList, type Incident } from './incidents';
import { trafficKey } from '@/features/execution/lib/rtp-traffic';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { traceLimit, type ShowTrace, type TraceLeg } from './live-desk-model';
import type { DeskRunProps, LiveSnapshot } from './use-live-desk';

type PanelProps = { state: LiveSnapshot; running: boolean };
type Inspect = (id: string) => void;

function traceIds(state: LiveSnapshot) {
  const ids = new Set<string>();
  for (const stream of [state.registers, state.calls]) {
    for (const log of stream) {
      const id = getEffectiveCallId(log);
      if (id) ids.add(id);
    }
  }
  return ids;
}

export function DeskTimeline({
  state,
  running,
  selected,
  quality,
  leg,
  compact,
}: PanelProps & { selected?: string; quality?: boolean; leg?: TraceLeg; compact?: boolean }) {
  const {
    locale,
    messages: { consoleInspector, monitor, scenarioTest },
  } = useI18n();
  const [query, setQuery] = useState(selected ?? '');
  const [pinned, setPinned] = useState(!!selected);
  const exact = pinned && selected;
  const { calls, registers } = useMemo(() => {
    if (!exact || !leg) return { calls: state.calls, registers: state.registers };
    const match = (log: ActionLog) => log.instanceId === leg.instanceId && getEffectiveCallId(log) === exact;
    return {
      calls: leg.registration ? [] : state.calls.filter(match),
      registers: leg.registration ? state.registers.filter(match) : [],
    };
  }, [state.calls, state.registers, exact, leg]);
  const missing = exact && !calls.some((log) => getEffectiveCallId(log) === exact) &&
    !registers.some((log) => getEffectiveCallId(log) === exact);
  const windowed = state.sent + state.received > state.registers.length + state.calls.length;
  return (
    <section
      className={cn(
        'operator-panel flex min-h-0 flex-col overflow-hidden',
        compact ? 'h-[clamp(26rem,50vh,42rem)]' : 'h-full min-h-80',
      )}
      aria-label={monitor.ladder}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
        <h2 className="operator-section-title mr-auto">{monitor.ladder}</h2>
        {windowed && (
          <span className="text-xs text-muted-foreground">
            {locale === 'ko'
              ? `최근 메시지만 표시 · 등록/통화 각 ${traceLimit}건`
              : `Recent messages only · up to ${traceLimit} each for registration and calls`}
          </span>
        )}
        <div className="relative min-w-32 flex-1 basis-40 @min-[35rem]/desk:max-w-64">
          <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input
            className="h-8 pl-8 font-mono text-xs shadow-none md:text-xs"
            type="search"
            value={query}
            placeholder={scenarioTest.callIdSearch}
            aria-label={scenarioTest.callIdSearch}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setPinned(false);
              setQuery(event.target.value);
            }}
          />
        </div>
        {query && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => {
              setPinned(false);
              setQuery('');
            }}
          >
            {consoleInspector.reset}
          </Button>
        )}
        {exact && <RunLogCallLink runId={state.logRunId} sipCallId={exact} />}
      </div>
      {missing ? (
        <div role="status" className="m-auto max-w-lg p-6 text-center text-xs text-muted-foreground">
          {locale === 'ko'
            ? '이 Call-ID의 메시지가 최근 SIP 기록에 없습니다.'
            : 'This Call-ID is outside the retained SIP trace.'}
        </div>
      ) : (
        <SipTimeline
          callMessages={calls}
          registerMessages={registers}
          actionLogs={state.logs}
          query={query}
          logRunId={state.logRunId}
          initialSelection={exact || undefined}
          initialQuality={quality}
          initialReceiver={exact && leg ? leg.instanceId : undefined}
          running={running}
          compact={compact}
          emptyMessage={running ? consoleInspector.waitingTimeline : monitor.noSip}
          noMatchingCalls={scenarioTest.noMatchingCalls}
        />
      )}
    </section>
  );
}

function TailLog({ logs, onTrace, empty }: { logs: ActionLog[]; onTrace: Inspect; empty: string }) {
  const {
    locale,
    messages: { consoleInspector: copy, monitor },
  } = useI18n();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(60);
  const query = search.trim().toLowerCase();
  const matches = query
    ? logs.filter(
        (log) => matchesLog(log, query) || log.sipMessage?.from?.includes(query) || log.sipMessage?.to?.includes(query),
      )
    : logs;
  return (
    <section className="operator-panel @container/log overflow-hidden" aria-label={copy.logs}>
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <h2 className="operator-section-title mr-auto flex items-center gap-2">
          <Logs className="size-4 text-muted-foreground" aria-hidden />
          {copy.logs}
        </h2>
        <span className="text-xs text-muted-foreground">
          {locale === 'ko' ? `최근 ${traceLimit}건 이내` : `Latest ${traceLimit} entries`}
        </span>
        <Input
          className="h-8 max-w-60 text-xs shadow-none md:text-xs"
          type="search"
          aria-label={copy.search}
          placeholder={copy.searchHint}
          value={search}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(60);
          }}
        />
      </header>
      {!matches.length ? (
        <p role="status" className="p-6 text-center text-xs text-muted-foreground">
          {query ? copy.noResults : empty}
        </p>
      ) : (
        <>
          <ol className="divide-y-0">
            {matches
              .slice(-limit)
              .reverse()
              .map((log) => (
                <ConsoleLogEntry
                  key={log.id}
                  log={log}
                  onOpenTimeline={log.sipMessage?.callId || log.negotiatedAudio?.callId ? onTrace : undefined}
                />
              ))}
          </ol>
          {matches.length > limit && (
            <div className="p-2 text-center">
              <Button type="button" size="xs" variant="ghost" onClick={() => setLimit(limit + 60)}>
                {formatMessage(monitor.showMore, { count: matches.length - limit })}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function DeskIssues({
  state,
  groups,
  outcome,
  onTrace,
  incidents,
}: {
  state: LiveSnapshot;
  groups: DeskRunProps['groups'];
  outcome?: DeskRunProps['outcome'];
  onTrace: ShowTrace;
  incidents: Incident[];
}) {
  const {
    locale,
    messages: { scenarioTest },
  } = useI18n();
  const text = poolLoadCopy[locale];
  const problems = outcome?.result.protocolChecks ?? [];
  const result = outcome?.result;
  const poolOnly =
    result?.execution === 'completed' &&
    result.metrics.pools?.some((p) => p.failed || p.timedOut || p.oneWay) &&
    result.checks.every((c) => c.passed) &&
    result.gates.every((g) => g.passed) &&
    !result.callChecks?.some((c) => !c.passed);
  return (
    <div className="grid min-w-0 gap-3 text-xs">
      <IncidentList items={incidents} groups={groups} runId={state.logRunId} onTrace={onTrace} />
      {outcome && !poolOnly && (
        <FailureDiagnosis
          verdict={outcome.result}
          log={state.logRunId ? { runId: state.logRunId } : undefined}
          ladder={{ callIds: traceIds(state), onShowCall: onTrace }}
        />
      )}
      {Array.from(state.history, ([id, series]) => {
        const sample = series.at(-1)!;
        if (!sample.stopReason && (!sample.final || (!sample.failed && !sample.timedOut && !sample.oneWay))) return null;
        return (
          <div key={id} className="operator-panel flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
            <strong className="flex items-center gap-2 text-destructive">
              <TriangleAlert className="size-4" aria-hidden />
              {locale === 'ko' ? '누적' : 'Run total'} · {redactSip(id)}
            </strong>
            <span>
              {text.labels.failed} <b>{sample.failed}</b>
            </span>
            {sample.timedOut != null && (
              <span>
                {text.labels.timedOut} <b>{sample.timedOut}</b>
              </span>
            )}
            {!!sample.oneWay && (
              <span>
                {text.labels.oneWay} <b>{sample.oneWay}</b>
              </span>
            )}
            {sample.stopReason && <span className="wrap-anywhere">{redactSip(sample.stopReason)}</span>}
            {sample.lastFailedCallId && (
              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                {text.lastFailed}
                <EvidenceLinks
                  instanceId={id}
                  callId={sample.lastFailedCallId}
                  track={state.tracks[trafficKey(id, sample.lastFailedCallId)]}
                  hasQuality={state.quality[`:${sample.lastFailedCallId}`]?.some((point) => point.instanceId === id)}
                  onTrace={onTrace}
                />
              </div>
            )}
          </div>
        );
      })}
      {!!problems.length && (
        <ul className="operator-panel divide-y">
          {problems.map((problem, i) => (
            <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 wrap-anywhere">
              <strong className="text-destructive">
                {redactSip(problem.message)} ×{problem.count}
              </strong>
              <span>{redactSip(problem.problem)}</span>
              {problem.callId && (
                <Button type="button" size="xs" variant="link" className="ml-auto" onClick={() => onTrace(problem.callId!)}>
                  {scenarioTest.sipTrace}
                  <ArrowUpRight aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Signals({ state }: { state: LiveSnapshot }) {
  const {
    messages: { monitor },
  } = useI18n();
  const traffic = useMemo(() => summarizeTraffic(state.registers, state.calls, []), [state.registers, state.calls]);
  if (!traffic.total) return null;
  return (
    <div className="grid min-w-0 content-start gap-2">
      <SignalDistribution traffic={traffic} />
      <TrafficSummary traffic={traffic} />
      <p className="text-xs leading-5 text-muted-foreground">{monitor.scope}</p>
    </div>
  );
}

export function DeskSystem({ state, running, onTrace }: PanelProps & { onTrace: Inspect }) {
  const {
    locale,
    messages: { consoleInspector: copy },
  } = useI18n();
  const text = poolLoadCopy[locale];
  return (
    <div className="grid min-w-0 gap-3">
      {state.history.size > 0 && (
        <section className="operator-panel divide-y text-xs">
          <h2 className="operator-section-title flex items-center gap-2 px-4 py-2.5">
            <Cpu className="size-4 text-[var(--accent-text)]" aria-hidden />
            {text.generator}
          </h2>
          {Array.from(state.history, ([id, series]) => {
            const sample = series.at(-1)!;
            const values = [
              [
                text.labels.cpuPercent,
                sample.cpuPercent != null && sample.elapsedMs > 0 && sample.rssBytes
                  ? `${sample.cpuPercent.toFixed(1)}%`
                  : '—',
              ],
              [text.labels.residentBytes, sample.residentBytes ? `${(sample.residentBytes / 1048576).toFixed(1)} MiB` : '—'],
              [text.labels.rssBytes, sample.rssBytes ? `${(sample.rssBytes / 1048576).toFixed(1)} MiB` : '—'],
              ['TX', sample.networkMeasured ? `${((sample.txBps ?? 0) / 1000).toFixed(1)} kbps` : '—'],
              ['RX', sample.networkMeasured ? `${((sample.rxBps ?? 0) / 1000).toFixed(1)} kbps` : '—'],
            ];
            return (
              <div key={id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="max-w-48 truncate font-mono font-semibold">{redactSip(id)}</span>
                <dl className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-6 gap-y-2">
                  {values.map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="font-mono text-sm font-semibold">{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
          <p className="px-4 py-2.5 leading-5 text-muted-foreground">{text.scope}</p>
        </section>
      )}
      <div
        className={cn(
          'grid min-w-0 items-start gap-3',
          state.sent + state.received > 0 && '@min-[60rem]/desk:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]',
        )}
      >
        <Signals state={state} />
        <TailLog
          logs={state.logs}
          empty={running ? copy.waitingLogs : locale === 'ko' ? '실행 로그가 없습니다.' : 'No execution logs.'}
          onTrace={onTrace}
        />
      </div>
    </div>
  );
}
