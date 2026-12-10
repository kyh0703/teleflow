import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Download, Play, Square } from 'lucide-react';
import { Events } from '@wailsio/runtime';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { formatMessage } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';
import type { ProtocolProblem, Result } from '../../../../bindings/teleflow/internal/app/execution/sipcheck/models';
import type { Outcome, Page } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import type { ActionLog } from '../types/execution';
import { useExecutionStore } from '../store/execution-store';
import { useBuiltInChecks } from '../hooks/use-built-in-checks';
import { SipTimeline } from './execution-timeline';
import { getEffectiveCallId } from './execution-timeline-model';
import { ScenarioTestHistory } from './scenario-test-history';
import { CallCheckResults, ScenarioTestRuleHint } from './scenario-test-rules';
import { MAX_LOAD_SAMPLES, POOL_LOAD_EVENT, PoolLoadMonitor, type PoolLoadEvent, type PoolLoadSample } from './pool-load-monitor';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { RunLogCallLink } from '@/features/logs/components/run-log-call-link';

interface ScenarioTestWorkspaceProps {
  open: boolean;
  scenarioId: string;
  initialRunId?: number;
  listRuns: (scenarioId: string, before: number) => Promise<Page>;
  scenarioName: string;
  loadProfile: { id: string; label: string; cps: string; concurrent: string; total: string }[];
  engineRunning: boolean;
  canStop: boolean;
  onRun: (expectations: string[], gate: string, runId: string) => Promise<Outcome | undefined>;
  onStop: () => Promise<void>;
  onExport: (scenarioName: string, logRunId: string, result: Result) => Promise<string>;
  onBack: () => void;
}

const views = ['setup', 'monitor', 'result', 'history'] as const;

export function ScenarioTestWorkspace({ open, scenarioId, initialRunId, listRuns, scenarioName, loadProfile, engineRunning, canStop, onRun, onStop, onExport, onBack }: ScenarioTestWorkspaceProps) {
  const { messages } = useI18n();
  const copy = messages.scenarioTest;
  const inputId = useId();
  const hintId = useId();
  const [inputOverride, setInputOverride] = useState<string>();
  const gateId = useId();
  const [gate, setGate] = useState('');
  const [pending, setPending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [result, setResult] = useState<Result>();
  const [logRunId, setLogRunId] = useState<string>();
  const [error, setError] = useState('');
  const [view, setView] = useState<(typeof views)[number]>(initialRunId ? 'history' : 'setup');
  const [exporting, setExporting] = useState(false);
  const [reportStatus, setReportStatus] = useState('');
  const [historyVersion, setHistoryVersion] = useState(0);
  const [requestedRunId, setRequestedRunId] = useState(initialRunId);
  const [historyError, setHistoryError] = useState('');
  const [loadHistory, setLoadHistory] = useState(() => new Map<string, PoolLoadSample[]>());
  const [runPools, setRunPools] = useState(loadProfile);
  const [trace, setTrace] = useState<ActionLog[]>([]);
  const [callQuery, setCallQuery] = useState('');
  const [runId, setRunId] = useState('');
  const builtInChecks = useBuiltInChecks(open && view === 'setup');
  const input = inputOverride ?? (builtInChecks === undefined ? '' : builtInChecks?.get(scenarioId) ?? 'INVITE=200');
  const heading = useRef<HTMLHeadingElement>(null);
  const canRun = builtInChecks !== undefined && Boolean(input.trim() || gate.trim()) && !pending && !engineRunning;
  const unsubscribe = useRef<(() => void) | undefined>(undefined);

  useEffect(() => () => unsubscribe.current?.(), []);
  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open]);

  async function run() {
    if (!canRun) return;
    const expectations = input.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const runId = crypto.getRandomValues(new Uint32Array(2)).join('-');
    setRunId(runId);
    setRequestedRunId(undefined);
    setRunPools(loadProfile);
    setTrace([]);
    setCallQuery('');
    setResult(undefined);
    setLogRunId(undefined);
    setReportStatus('');
    unsubscribe.current?.();
    setLoadHistory(new Map());
    const stopTrace = useExecutionStore.subscribe((state, previous) => {
      if (state.sipMessages !== previous.sipMessages) setTrace(state.sipMessages);
    });
    const stopLoad = loadProfile.length === 0 ? undefined : Events.On(POOL_LOAD_EVENT, (event) => {
      const update = event.data as PoolLoadEvent | null;
      if (update?.runId !== runId || !update.sample) return;
      const { sample } = update;
      setLoadHistory((current) => {
        const pool = current.get(sample.poolId) ?? [];
        const last = pool.at(-1);
        if (last && (last.final || sample.elapsedMs < last.elapsedMs)) return current;
        const sameTime = sample.elapsedMs === last?.elapsedMs;
        const next = sameTime ? pool.slice(0, -1) : pool.slice(-(MAX_LOAD_SAMPLES - 1));
        next.push(sample);
        const history = new Map(current);
        history.set(sample.poolId, next);
        return history;
      });
    });
    unsubscribe.current = () => {
      stopLoad?.();
      stopTrace();
    };
    setView('monitor');
    setPending(true);
    setError('');
    setHistoryError('');
    try {
      const next = await onRun(expectations, gate.trim(), runId);
      if (next) {
        setResult(next.result);
        setLogRunId(next.logRunId);
        setHistoryError(next.historyError);
        if (!next.historyError) setHistoryVersion((value) => value + 1);
      } else {
        setRunId('');
        setView('setup');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setRunId('');
      setView('setup');
    } finally {
      unsubscribe.current?.();
      unsubscribe.current = undefined;
      setPending(false);
    }
  }

  async function stop() {
    setStopping(true);
    try {
      await onStop();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setStopping(false);
    }
  }

  async function exportReport() {
    if (!result) return;
    setExporting(true);
    setReportStatus('');
    try {
      const path = await onExport(scenarioName, logRunId ?? '', result);
      if (path) setReportStatus(copy.reportSaved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setExporting(false);
    }
  }

  const verdict = result?.execution === 'stopped' ? copy.stopped : result?.passed ? copy.passed : copy.failed;
  const labels = { setup: copy.testView, monitor: copy.monitor, result: copy.result, history: copy.historyTitle };
  if (!open) return null;

  return (
    <section aria-label={copy.title} className="@container/workbench flex h-full min-h-0 min-w-0 flex-col bg-background">
      <header className="shrink-0 space-y-2 border-b border-border bg-card px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Button type="button" variant="ghost" size="icon-sm" aria-label={copy.backToCanvas} title={copy.backToCanvas} disabled={pending} onClick={onBack}>
              <ArrowLeft aria-hidden="true" />
            </Button>
            <div className="min-w-0">
              <h2 ref={heading} tabIndex={-1} className="text-sm font-semibold outline-none">{copy.title}</h2>
              <p className="truncate text-xs text-muted-foreground" title={scenarioName}>{scenarioName}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="status" className={cn('rounded-md border px-2.5 py-1 text-xs font-semibold',
              pending ? 'border-primary/30 text-primary' : result?.execution === 'stopped' || !result ? 'border-border text-muted-foreground'
                : result.passed ? 'border-emerald-600/30 text-emerald-700 dark:text-emerald-300' : 'border-destructive/30 text-destructive')}>
              {pending ? copy.running : result ? verdict : copy.ready}
            </div>
            {pending && (
              <Button type="button" variant="outline" size="sm" disabled={stopping || !canStop} onClick={() => void stop()}>
                <Square aria-hidden="true" /> {copy.stop}
              </Button>
            )}
            {logRunId && !pending && <Button type="button" variant="outline" size="sm" onClick={() => openRunLog({ runId: logRunId })}>{messages.runLogs.openRun}</Button>}
            {result && !pending && (
              <Button type="button" variant="outline" size="sm" onClick={() => void exportReport()} disabled={exporting}>
                <Download aria-hidden="true" /> {copy.exportReport}
              </Button>
            )}
          </div>
        </div>
        <nav aria-label={copy.title} className="flex flex-wrap gap-1">
          {views.map((tab) => (
            <Button key={tab} type="button" size="sm" variant={view === tab ? 'secondary' : 'ghost'} aria-pressed={view === tab}
              disabled={(tab === 'result' && !result) || (tab === 'monitor' && !runId)} onClick={() => setView(tab)}>
              {labels[tab]}
            </Button>
          ))}
        </nav>
        {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
        {historyError && <p role="alert" className="break-words text-sm text-destructive">{copy.historySaveError}: {historyError}</p>}
        {reportStatus && <p role="status" className="text-xs text-muted-foreground">{reportStatus}</p>}
      </header>
      <div className={cn('min-h-0 flex-1 overflow-auto', view !== 'monitor' && 'p-4')}>
        {view === 'monitor' && (
          <div className="grid min-h-full grid-cols-1 items-stretch @min-[46rem]/workbench:grid-cols-[minmax(14rem,0.8fr)_minmax(0,1.7fr)]">
            <div className="min-w-0 border-b border-border bg-muted/30 p-4 @min-[46rem]/workbench:border-r @min-[46rem]/workbench:border-b-0">
              {runPools.length > 0 ? <PoolLoadMonitor pools={runPools} history={loadHistory} running={pending} /> : (
                <section aria-label={copy.liveLoad} className="space-y-2">
                  <h3 className="text-sm font-semibold">{copy.liveLoad}</h3>
                  <p className="text-xs text-muted-foreground">{copy.noPool}</p>
                </section>
              )}
            </div>
            <section aria-label={copy.sipTrace} className="flex h-[min(65vh,42rem)] min-h-80 min-w-0 flex-col @min-[46rem]/workbench:h-full">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
                <h3 className="text-sm font-semibold">{copy.sipTrace}</h3>
                <input type="search" aria-label={copy.callIdSearch} placeholder={copy.callIdSearch} value={callQuery}
                  onChange={(event) => setCallQuery(event.target.value)} className="w-full max-w-56 rounded-md border border-input bg-background px-2 py-1 text-xs" />
              </div>
              <SipTimeline key={runId} callMessages={trace} query={callQuery} compact emptyMessage={copy.noSipTrace} noMatchingCalls={copy.noMatchingCalls} />
            </section>
          </div>
        )}
        {view === 'history' && <ScenarioTestHistory key={historyVersion} scenarioId={scenarioId} listRuns={listRuns} initialRunId={requestedRunId} />}
        {view === 'result' && result && (
          <div className="mx-auto max-w-4xl">
            <ScenarioTestResult result={result} onShowCall={(callId) => { setCallQuery(callId); setView('monitor'); }}
              trace={trace} logRunId={logRunId} />
          </div>
        )}
        {view === 'setup' && <div className="mx-auto grid max-w-3xl gap-4">
        <section aria-label={copy.loadProfile} className="grid gap-2 rounded-md border border-border bg-card px-3 py-2">
          <h3 className="text-sm font-semibold">{copy.loadProfile}</h3>
          {loadProfile.length === 0 ? (
            <p className="text-xs text-muted-foreground">{copy.noPool}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="text-muted-foreground"><tr>
                  <th scope="col">{copy.pool}</th><th scope="col">CPS</th>
                  <th scope="col">{copy.concurrent}</th><th scope="col">{copy.total}</th>
                </tr></thead>
                <tbody>{loadProfile.map((pool) => (
                  <tr className="border-t border-border" key={pool.id}>
                    <th scope="row" className="py-1 pr-2 font-medium">{pool.label}</th>
                    <td>{pool.cps}</td><td>{pool.concurrent}</td><td>{pool.total}</td>
                  </tr>
                ))}</tbody>
              </table>
              <p className="mt-1 text-xs text-muted-foreground">{copy.editPool}</p>
            </div>
          )}
        </section>
        <p className="text-sm text-muted-foreground">{copy.description}</p>
        <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); void run(); }}>
          <label htmlFor={inputId} className="text-sm font-medium">{copy.expectations}</label>
          <textarea
            id={inputId}
            aria-describedby={hintId}
            rows={3}
            spellCheck={false}
            value={input}
            disabled={pending}
            onChange={(event) => setInputOverride(event.target.value)}
            className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          />
          {builtInChecks == null && <p role="status" className="text-xs text-muted-foreground">
            {builtInChecks === undefined ? copy.loadingDefaults : copy.defaultsUnavailable}
          </p>}
          <ScenarioTestRuleHint id={hintId} />
          <label htmlFor={gateId} className="text-sm font-medium">{copy.gates}</label>
          <input
            id={gateId}
            spellCheck={false}
            placeholder="asr>=99,p95<=300,loss<=1,mos>=4,problems<=0"
            disabled={pending}
            value={gate}
            onChange={(event) => setGate(event.target.value)}
            className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          />
          <div className="flex items-center justify-end gap-2">
            <Button type="submit" size="sm" disabled={!canRun}>
              <Play aria-hidden="true" /> {copy.run}
            </Button>
          </div>
        </form>
        </div>}
      </div>
    </section>
  );
}

function ScenarioTestResult({ result, trace, onShowCall, logRunId }: { result: Result; trace: ActionLog[]; onShowCall: (callId: string) => void; logRunId?: string }) {
  const { messages } = useI18n();
  const copy = messages.scenarioTest;
  const stopped = result.execution === 'stopped';
  const quality = result.metrics.rtp;
  const callIds = new Set<string>();
  for (const message of trace) {
    const callId = getEffectiveCallId(message);
    if (callId !== null) callIds.add(callId);
  }
  return (
    <section className="grid gap-2 border-t border-border pt-3" aria-label={copy.result}>
      <h3 role="status" className={cn('text-sm font-semibold', result.passed ? 'text-emerald-700 dark:text-emerald-300' : stopped ? 'text-muted-foreground' : 'text-destructive')}>
        {stopped ? copy.stopped : result.passed ? copy.passed : copy.failed}
      </h3>
      {result.error && <p className="break-words text-sm text-destructive">{result.error}</p>}
      <h4 className="text-xs font-semibold text-muted-foreground">{copy.signaling}</h4>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-md border border-border bg-card px-3 py-2 text-xs sm:grid-cols-4">
        <div><dt className="text-muted-foreground">{copy.calls}</dt><dd>{result.metrics.answered} / {result.metrics.attempted}</dd></div>
        <div><dt className="text-muted-foreground">ASR</dt><dd>{result.metrics.asr == null ? '—' : `${result.metrics.asr.toFixed(2)}%`}</dd></div>
        <div><dt className="text-muted-foreground">p95</dt><dd>{result.metrics.p95 == null ? '—' : `${result.metrics.p95} ms`}</dd></div>
        <div><dt className="text-muted-foreground">{copy.samples}</dt><dd>{result.metrics.responseSamples}</dd></div>
      </dl>
      <h4 className="text-xs font-semibold text-muted-foreground">{copy.mediaQuality}</h4>
      {quality.windows === 0 ? (
        <p className="text-xs text-muted-foreground">{copy.noMediaWindow}</p>
      ) : quality.received === 0 ? (
        <p className="text-xs text-muted-foreground">{copy.noMediaPackets}</p>
      ) : (
        <dl className="grid grid-cols-2 gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs tabular-nums sm:grid-cols-4">
          <div><dt className="text-muted-foreground">{copy.packets}</dt><dd>{quality.received} / {quality.lost}</dd></div>
          <div><dt className="text-muted-foreground">{copy.loss}</dt><dd>{quality.lossPercent == null ? '—' : `${quality.lossPercent.toFixed(2)}%`}</dd></div>
          <div><dt className="text-muted-foreground">{copy.jitter}</dt><dd>{quality.jitterMs == null ? '—' : `${quality.jitterMs.toFixed(2)} ms`}</dd></div>
          <div><dt className="text-muted-foreground">{copy.mos}</dt><dd>{quality.mos == null ? '—' : quality.mos.toFixed(2)}</dd></div>
        </dl>
      )}
      {quality.windows > 0 && (
        <p className="text-xs text-muted-foreground">
          {copy.rtpCoverage}: {copy.loss} {quality.lossWindows}/{quality.windows} · {copy.jitter} {quality.jitterWindows}/{quality.windows} · MOS {quality.mosWindows}/{quality.windows}
        </p>
      )}
      {result.gates.length > 0 && (
        <ul className="grid gap-1 text-sm" aria-label={copy.gates}>
          {result.gates.map((threshold, index) => (
            <li key={`${threshold.metric}:${index}`} className="flex flex-wrap items-baseline gap-x-2 rounded-md border border-border px-3 py-2">
              <span className={cn('font-semibold', !threshold.passed && 'text-destructive')}>{threshold.passed ? copy.passed : copy.notMet}</span>
              <code>{threshold.metric}{threshold.operator}{threshold.limit}</code>
              <span className="text-muted-foreground">{copy.observed}: {threshold.actual == null
                ? copy.noSamples
                : `${threshold.actual.toLocaleString(undefined, { maximumFractionDigits: 2 })}${threshold.metric === 'asr' || threshold.metric === 'loss' ? '%' : threshold.metric === 'mos' || threshold.metric === 'problems' ? '' : ' ms'}`}</span>
            </li>
          ))}
        </ul>
      )}
      <ProtocolCheckResults result={result} callIds={callIds} onShowCall={onShowCall} logRunId={logRunId} />
      <CallCheckResults checks={result.callChecks} stopped={stopped} ladder={{ callIds, onShowCall }} logRunId={logRunId} />
      {result.checks.map((check, index) => (
        <details key={`${check.method}=${check.code}:${index}`} open={!check.passed} className="rounded-md border border-border bg-card">
          <summary className="cursor-pointer px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring">
            <span className={cn('mr-2 font-semibold', !check.passed && 'text-destructive')}>
              {check.passed ? copy.passed : stopped ? copy.notMet : copy.failed}
            </span>
            <code>{check.method} {check.code}</code>
            <span className="ml-2 text-muted-foreground">{copy.observed}: {check.observedCodes.join(', ') || copy.noResponse}</span>
          </summary>
          <div className="border-t border-border px-3 py-2">
            {(result.evidence[check.method] ?? []).length > 0 ? (
              <ul className="divide-y divide-border text-xs">
                {result.evidence[check.method]?.map((message) => (
                  <li key={`${message.direction}:${message.code}`} className="grid gap-1 py-2 sm:grid-cols-[4.5rem_minmax(8rem,1fr)_minmax(0,2fr)]">
                    <span className="text-muted-foreground">{message.direction === 'sent' ? copy.sent : copy.received}</span>
                    <code className="break-words">{message.code ? `${message.code} ${message.reason}`.trim() : `${check.method} ${copy.request}`}</code>
                    <div className="min-w-0 break-all text-muted-foreground">
                      {message.callId && (callIds.has(message.callId)
                        ? <button type="button" className="text-left font-mono text-primary underline underline-offset-2" onClick={() => { if (message.callId) onShowCall(message.callId); }}>{message.callId}</button>
                        : <code>{message.callId}</code>)}
                      <RunLogCallLink runId={logRunId} sipCallId={message.callId} />
                      {(message.instance || message.time) && <div>{[message.instance, message.time].filter(Boolean).join(' · ')}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-muted-foreground">{copy.noEvidence}</p>}
          </div>
        </details>
      ))}
    </section>
  );
}

function ProtocolCheckResults({ result, callIds, onShowCall, logRunId }: { result: Result; callIds: ReadonlySet<string>; onShowCall: (callId: string) => void; logRunId?: string }) {
  const { messages } = useI18n();
  const copy = messages.scenarioTest;
  const total = result.metrics.sipMessages ?? 0;
  if (total === 0) return null;
  const problems: ProtocolProblem[] = result.protocolChecks ?? [];
  const count = (value: number, one: string, other: string) => value === 1 ? one : formatMessage(other, { count: value });
  return (
    <section aria-label={copy.protocolTitle} className="grid gap-2">
      <h4 className="text-xs font-semibold text-muted-foreground">{copy.protocolTitle}</h4>
      <p className="text-xs text-muted-foreground">{copy.protocolHint}</p>
      {problems.length === 0 ? (
        <p className="rounded-md border border-border bg-card px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {formatMessage(copy.protocolClean, { messages: total })}
        </p>
      ) : (
        <>
          <p className="text-sm">
            {formatMessage(copy.protocolSummary, {
              problems: count(result.metrics.sipProblems, copy.protocolProblemOne, copy.protocolProblemOther),
              kinds: count(problems.length, copy.protocolKindOne, copy.protocolKindOther),
              messages: total,
            })}
          </p>
          {(result.metrics.protocolKindsDropped ?? 0) > 0 && (
            <p className="text-xs text-muted-foreground">{formatMessage(copy.protocolKindsDropped, { count: result.metrics.protocolKindsDropped })}</p>
          )}
          <ul className="grid gap-1 text-xs">
            {problems.map((problem) => (
              <li key={`${problem.direction}:${problem.message}:${problem.problem}`} className="grid gap-1 rounded-md border border-amber-400/60 bg-card px-3 py-2 dark:border-amber-500/40">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-semibold text-amber-700 dark:text-amber-300">
                    {problem.direction === 'sent' ? copy.sent : copy.received} <code>{problem.message}</code>
                  </span>
                  <span className="tabular-nums text-muted-foreground">×{problem.count}</span>
                  {problem.callId && (callIds.has(problem.callId) ? (
                    <button type="button" className="max-w-full text-left font-mono break-all text-primary underline underline-offset-2"
                      onClick={() => onShowCall(problem.callId!)}>{problem.callId}</button>
                  ) : <code className="break-all text-muted-foreground">{problem.callId}</code>)}
                  <RunLogCallLink runId={logRunId} sipCallId={problem.callId} />
                </div>
                <p className="break-words">{problem.problem}</p>
                {problem.example && <p className="break-words font-mono text-muted-foreground">{problem.example}</p>}
                {problem.raw && (
                  <details>
                    <summary className="cursor-pointer text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">{problem.rewritten ? copy.protocolShowRewritten : copy.protocolShowMessage}</summary>
                    <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-[11px]">{problem.raw}</pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
