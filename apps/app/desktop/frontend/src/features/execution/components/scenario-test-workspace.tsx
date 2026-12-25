import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useIsMutating, useMutation } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { ArrowLeft, Download, Play, Square, Volume2, VolumeX } from 'lucide-react';
import { notifyCompletion, poolFailures, useCompletionSound } from './test-completion';
import { Events } from '@wailsio/runtime';
import { ControlPool, SetPoolLoad } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { PerformanceSetup, type UpdatePool } from './performance-setup';
import { RoleControl } from '@/features/desk/pool-roles';
import type { DeskGroup } from '@/features/desk/live-desk-model';
import { poolPerformanceIssue } from '@/features/scenario/builder/lib/pool-load-plan';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { useI18n } from '@/lib/i18n/provider';
import { formatMessage } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';
import type { ProtocolProblem, Result } from '../../../../bindings/teleflow/internal/app/execution/sipcheck/models';
import type { Outcome, Page } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import type { ActionLog } from '../types/execution';
import { useExecutionStore } from '../store/execution-store';
import { useBuiltInChecks } from '../hooks/use-built-in-checks';
import { executeTestRun, parseExpectationLines, stopSchedule, testWorkKey, useTestSchedule, type ScheduleLoadProfile } from '../hooks/use-test-schedule';
import { SipTimeline } from './execution-timeline';
import { RegistrationBoard } from './registration-board';
import { getEffectiveCallId } from './execution-timeline-model';
import { FailureDiagnosis } from './failure-diagnosis';
import { ScenarioTestHistory } from './scenario-test-history';
import { ScenarioTestSchedule } from './scenario-test-schedule';
import { CallCheckResults, ScenarioTestRuleHint } from './scenario-test-rules';
import { gateUnit } from './gate-unit';
import { MAX_LOAD_SAMPLES, POOL_LOAD_EVENT, PoolLoadMonitor, type PoolLoadEvent, type PoolLoadSample } from './pool-load-monitor';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { RunLogCallLink } from '@/features/logs/components/run-log-call-link';
import { ProfileChip } from '@/features/register-profiles/components/profile-chip';

interface ScenarioTestWorkspaceProps {
  open: boolean;
  scenarioId: string;
  initialRunId?: number;
  defaultExpectations?: string;
  listRuns: (scenarioId: string, before: number) => Promise<Page>;
  scenarioName: string;
  loadProfile: ScheduleLoadProfile;
  roleGroups?: (DeskGroup & { manual: boolean })[];
  onUpdatePool?: UpdatePool;
  engineRunning: boolean;
  canStop: boolean;
  usesRegisterProfile?: boolean;
  onRun: (expectations: string[], gate: string, runId: string) => Promise<Outcome | undefined>;
  onPrepareSchedule?: () => Promise<string | undefined>;
  onStop: () => Promise<void>;
  onExport: (scenarioName: string, logRunId: string, result: Result) => Promise<string>;
  onExportBundle: (expectations: string[], gate: string) => Promise<string>;
  onBack: () => void;
}

const views = ['setup', 'monitor', 'result', 'history'] as const;
const LivePoolMonitor = memo(PoolLoadMonitor);

export function ScenarioTestWorkspace({ open, scenarioId, initialRunId, defaultExpectations, listRuns, scenarioName, loadProfile, roleGroups, onUpdatePool, engineRunning, canStop, usesRegisterProfile, onRun, onPrepareSchedule, onStop, onExport, onExportBundle, onBack }: ScenarioTestWorkspaceProps) {
  const { messages, locale } = useI18n();
  const copy = messages.scenarioTest;
  const inputId = useId();
  const hintId = useId();
  const active = useTestSchedule(state => state.active);
  const approved = active?.scenarioId === scenarioId ? active : undefined;
  const review = useTestSchedule(state => state.review?.scenarioId === scenarioId ? state.review : undefined);
  const scheduledRun = useTestSchedule(state => state.live?.scenarioId === scenarioId);
  const [inputOverride, setInputOverride] = useState(approved?.input);
  const gateId = useId();
  const [gate, setGate] = useState(approved?.gate ?? '');
  const [result, setResult] = useState<Result>();
  const sound = useCompletionSound(state => state.enabled);
  const soundLabel = locale === 'ko' ? '시험 종료음' : 'Test completion sound';
  const [logRunId, setLogRunId] = useState<string>();
  const [error, setError] = useState('');
  const [view, setView] = useState<(typeof views)[number]>(initialRunId ? 'history' : 'setup');
  const [reportStatus, setReportStatus] = useState('');
  const [historyVersion, setHistoryVersion] = useState(0);
  const [requestedRunId, setRequestedRunId] = useState(initialRunId);
  const [historyError, setHistoryError] = useState<string | true>('');
  const [loadHistory, setLoadHistory] = useState(() => new Map<string, PoolLoadSample[]>());
  const [runPools, setRunPools] = useState(loadProfile);
  const [trace, setTrace] = useState<ActionLog[]>([]);
  const [audio, setAudio] = useState<ActionLog[]>([]);
  const [callQuery, setCallQuery] = useState('');
  const [runId, setRunId] = useState('');
  const applyLoad = useCallback((poolId: string, cps: number, concurrency: number) => SetPoolLoad(runId, poolId, cps, concurrency), [runId]);
  const controlLoad = useCallback((poolId: string, action: string, value: number) => ControlPool(runId, poolId, action, value), [runId]);
  const builtInChecks = useBuiltInChecks(open && view === 'setup');
  const input = inputOverride ?? approved?.input ?? (builtInChecks === undefined ? '' : builtInChecks?.get(scenarioId) ?? defaultExpectations ?? 'INVITE=200');
  const heading = useRef<HTMLHeadingElement>(null);
  const unsubscribe = useRef<(() => void) | undefined>(undefined);
  const busy = useIsMutating({ mutationKey: testWorkKey }, queryClient) > 0;
  const invalidPool = loadProfile.find(pool => pool.settings && poolPerformanceIssue(pool.settings));
  const canRun = !invalidPool && builtInChecks !== undefined && Boolean(input.trim() || gate.trim()) && !busy && !engineRunning;
  const traceSearch = useRef<HTMLInputElement>(null);
  const manual = useIsMutating({ mutationKey: [...testWorkKey, 'manual', scenarioId] }, queryClient);
  const pending = manual > 0 || scheduledRun;
  const showFailedCall = useCallback((sipCallId: string) => {
    if (!pending && logRunId) return openRunLog({ runId: logRunId, sipCallId });
    setCallQuery(sipCallId);
    traceSearch.current?.focus();
    traceSearch.current?.scrollIntoView({ block: 'center' });
  }, [pending, logRunId]);
  const reportError = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause));
  const { mutate: stop, isPending: stopping } = useMutation({
    mutationKey: [...testWorkKey, 'stop'], mutationFn: onStop, onError: reportError,
  }, queryClient);
  const { mutate: exportReport, isPending: exporting } = useMutation({
    mutationKey: [...testWorkKey, 'report'],
    mutationFn: (verdict: Result) => onExport(scenarioName, logRunId ?? '', verdict),
    onMutate: () => setReportStatus(''),
    onSuccess: path => { if (path) setReportStatus(copy.reportSaved); },
    onError: reportError,
  }, queryClient);
  const { mutate: exportBundle, isPending: exportingBundle } = useMutation({
    mutationKey: [...testWorkKey, 'bundle'],
    mutationFn: () => onExportBundle(parseExpectationLines(input), gate.trim()),
    onMutate: () => { setReportStatus(''); setError(''); },
    onSuccess: path => { if (path) setReportStatus(copy.ciBundleSaved); },
    onError: reportError,
  }, queryClient);

  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open]);

  const observeRun = useCallback(async (runId: string, outcome: Promise<Outcome | undefined>, pools: ScheduleLoadProfile, scheduled: boolean) => {
    setRunId(runId);
    if (!scheduled) setRequestedRunId(undefined);
    setView(current => scheduled && current === 'history' ? current : 'monitor');
    setRunPools(pools);
    const live = scheduled ? useExecutionStore.getState() : undefined;
    setTrace(live?.sipMessages ?? []);
    setAudio(live?.actionLogs.filter(log => log.negotiatedAudio) ?? []);
    setCallQuery('');
    setResult(undefined);
    setLogRunId(undefined);
    setReportStatus('');
    setLoadHistory(new Map());
    const stopTrace = useExecutionStore.subscribe((state, previous) => {
      if (state.sipMessages !== previous.sipMessages) setTrace(state.sipMessages);
      if (state.actionLogs !== previous.actionLogs && state.actionLogs.at(-1)?.negotiatedAudio) {
        setAudio(state.actionLogs.filter(log => log.negotiatedAudio));
      }
    });
    const stopLoad = Events.On(POOL_LOAD_EVENT, (event) => {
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
    const release = () => {
      stopLoad?.();
      stopTrace();
    };
    unsubscribe.current = release;
    setError('');
    setHistoryError('');
    try {
      const next = await outcome;
      if (unsubscribe.current !== release) return;
      if (next) {
        setResult(next.result);
        const finalSamples = next.result.metrics?.pools;
        if (finalSamples?.length) {
          setLoadHistory(current => {
            const history = new Map(current);
            for (const sample of finalSamples) {
              const series = current.get(sample.poolId) ?? [];
              if (!series.at(-1)?.final) history.set(sample.poolId, [...series.slice(1 - MAX_LOAD_SAMPLES), sample]);
            }
            return history;
          });
        }
        if (!next.result.passed && next.result.execution !== 'stopped') {
          setView((current) => current === 'monitor' ? 'result' : current);
        }
        setLogRunId(next.logRunId);
        setHistoryError(scheduled && next.historyError ? true : next.historyError);
        if (!next.historyError) setHistoryVersion((value) => value + 1);
        return;
      }
    } catch (cause) {
      if (unsubscribe.current !== release) return;
      if (!scheduled) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (unsubscribe.current === release) {
        release();
        unsubscribe.current = undefined;
      }
    }
    setRunId('');
    setView(current => current === 'history' ? current : 'setup');
  }, []);

  useLayoutEffect(() => () => {
    unsubscribe.current?.();
    unsubscribe.current = undefined;
  }, [scenarioId]);

  useLayoutEffect(() => {
    if (!open) return;
    return useTestSchedule.subscribe(state => state.live, live => {
      if (live?.scenarioId === scenarioId && !unsubscribe.current) void observeRun(live.runId, live.outcome, live.loadProfile, true);
    }, { fireImmediately: true });
  }, [open, scenarioId, observeRun]);

  useLayoutEffect(() => {
    if (!open || !review) return;
    if (review.testRunId) {
      setRequestedRunId(review.testRunId);
      setView('history');
    } else if (review.unsaved) {
      if (review.runId !== runId) {
        setTrace([]);
        setRunId('');
      }
      setResult(review.unsaved.result);
      setLogRunId(review.unsaved.logRunId);
      setHistoryError(review.unsaved.historyError ? true : '');
      setView('result');
    }
    useTestSchedule.setState({ review: undefined });
  }, [open, review, runId]);

  function run() {
    if (!canRun || unsubscribe.current || queryClient.isMutating({ mutationKey: testWorkKey }) || useExecutionStore.getState().status === 'running') return;
    const id = crypto.getRandomValues(new Uint32Array(2)).join('-');
    const outcome = executeTestRun('manual', scenarioId, async () => {
      const next = await onRun(parseExpectationLines(input), gate.trim(), id);
      if (next) notifyCompletion(next, scenarioName, locale);
      return next;
    });
    void observeRun(id, outcome, loadProfile, false);
  }

  const verdict = result?.execution === 'stopped' ? copy.stopped : result?.passed ? copy.passed : copy.failed;
  const failures = result ? poolFailures(result) : 0;
  const labels = { setup: copy.testView, monitor: copy.monitor, result: copy.result, history: copy.historyTitle };
  if (!open) return null;

  return (
    <section aria-label={copy.title} className="operator-surface @container/workbench flex h-full min-h-0 min-w-0 flex-col">
      <header className="operator-bar shrink-0 space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Button type="button" variant="ghost" size="icon-sm" aria-label={copy.backToCanvas} title={copy.backToCanvas} disabled={pending} onClick={onBack}>
              <ArrowLeft aria-hidden="true" />
            </Button>
            <div className="min-w-0">
              <h2 ref={heading} tabIndex={-1} className="text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">{copy.title}</h2>
              <p className="truncate text-xs text-muted-foreground" title={scenarioName}>{scenarioName}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="ghost" size="icon-sm" title={soundLabel} aria-label={soundLabel} aria-pressed={sound}
              onClick={() => useCompletionSound.setState({ enabled: !sound })}>
              {sound ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
            </Button>
            <Badge role="status" variant="outline" className={cn('px-2.5 py-1 text-xs font-semibold',
              pending ? 'border-primary/30 text-primary' : result?.execution === 'stopped' || !result ? 'border-border text-muted-foreground'
                : !result.passed ? 'border-destructive/30 text-destructive' : failures ? 'bg-[var(--flow-event)] text-[var(--flow-event-ink)]'
                  : 'border-emerald-600/30 text-emerald-700 dark:text-emerald-300')}>
              {pending ? copy.running : result ? verdict : copy.ready}
              {!pending && failures > 0 && (locale === 'ko' ? ` · 통화 실패 ${failures}건` : ` · ${failures} failed calls`)}
            </Badge>
            {pending && (
              <Button type="button" variant="outline" size="sm" disabled={stopping || !canStop} onClick={() => void stop()}>
                <Square aria-hidden="true" /> {copy.stop}
              </Button>
            )}
            {logRunId && !pending && <Button type="button" variant="outline" size="sm" onClick={() => openRunLog({ runId: logRunId })}>{messages.runLogs.openRun}</Button>}
            {result && !pending && (
              <Button type="button" variant="outline" size="sm" onClick={() => exportReport(result)} disabled={exporting}>
                <Download aria-hidden="true" /> {copy.exportReport}
              </Button>
            )}
          </div>
        </div>
        <nav aria-label={copy.title} className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-muted p-1">
          {views.map((tab) => (
            <Button key={tab} type="button" size="sm" variant="ghost" aria-pressed={view === tab}
              className="h-7 rounded-lg px-3 text-[13px] text-muted-foreground aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-sm"
              disabled={(tab === 'result' && !result) || (tab === 'monitor' && !runId)} onClick={() => setView(tab)}>
              {labels[tab]}
            </Button>
          ))}
        </nav>
        {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
        {historyError && <p role="alert" className="break-words text-sm text-destructive">{copy.historySaveError}{historyError !== true && `: ${historyError}`}</p>}
        {reportStatus && <p role="status" className="text-xs text-muted-foreground">{reportStatus}</p>}
      </header>
      <div className={cn('min-h-0 flex-1 overflow-auto', view !== 'monitor' && 'p-4')}>
        {view === 'monitor' && (
          <div className="flex min-h-full min-w-0 flex-col">
            {roleGroups?.map(group => <RoleControl key={group.id} group={group} sample={loadHistory.get(group.id)?.at(-1)} active={pending} onControl={controlLoad} />)}
            <RegistrationBoard className="border-b bg-muted/20 p-4" />
            {runPools.length > 0 && <div className="min-w-0 border-b bg-muted/20 p-4">
              <LivePoolMonitor key={runId} pools={runPools} history={loadHistory} running={pending}
                onApply={applyLoad} onControl={controlLoad} onShowCall={showFailedCall} />
            </div>}
            <section aria-label={copy.sipTrace} className="flex h-[min(65vh,42rem)] min-h-80 min-w-0 grow flex-col">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
                <h3 className="text-sm font-semibold">{copy.sipTrace}</h3>
                <Input ref={traceSearch} type="search" aria-label={copy.callIdSearch} placeholder={copy.callIdSearch} value={callQuery}
                  onChange={(event) => setCallQuery(event.target.value)} className="w-full max-w-56 rounded-md border border-input bg-background px-2 py-1 text-xs" />
              </div>
              <SipTimeline key={runId} callMessages={[]} sipMessages={trace} actionLogs={audio} query={callQuery} compact logRunId={logRunId} running={pending} emptyMessage={copy.noSipTrace} noMatchingCalls={copy.noMatchingCalls} />
            </section>
          </div>
        )}
        {view === 'history' && <ScenarioTestHistory key={historyVersion} scenarioId={scenarioId} listRuns={listRuns} initialRunId={requestedRunId} />}
        {view === 'result' && result && (
          <div className="operator-panel mx-auto max-w-4xl p-4">
            <ScenarioTestResult result={result} onShowCall={(callId) => { setCallQuery(callId); setView('monitor'); }}
              trace={trace} logRunId={logRunId} />
          </div>
        )}
        {view === 'setup' && <div className={cn('mx-auto grid items-start gap-4', loadProfile.length ? 'max-w-7xl @min-[60rem]/workbench:grid-cols-[minmax(0,1.25fr)_minmax(22rem,1fr)]' : 'max-w-3xl')}>
        <PerformanceSetup pools={loadProfile} onUpdate={onUpdatePool} disabled={busy || engineRunning || Boolean(active)} />
        <div className="grid min-w-0 gap-3">
        {roleGroups && roleGroups.length > 0 && <section className="operator-panel grid gap-2 p-4 text-sm">
          {roleGroups.map(group => <div key={group.id} className="flex flex-wrap items-center justify-between gap-2">
            <strong className="font-mono">{group.role?.toUpperCase()} · {group.startDn}–{group.endDn}</strong>
            <span className="text-xs text-muted-foreground">{group.manual ? messages.poolRole.manual : group.role === 'uas' ? (locale === 'ko' ? '중지할 때까지 반복 수신' : 'Listen until stopped') : messages.poolRole.automatic}</span>
          </div>)}
        </section>}
        <form className="operator-panel grid min-w-0 gap-3 p-4" onSubmit={(event) => { event.preventDefault(); void run(); }}>
          <p className="text-sm leading-5 text-muted-foreground">{copy.description}</p>
          {invalidPool?.settings && <p className="text-sm text-destructive" role="alert">{invalidPool.label}: {poolPerformanceIssue(invalidPool.settings, locale)}</p>}
          <label htmlFor={inputId} className="text-sm font-medium">{copy.expectations}</label>
          <Textarea
            id={inputId}
            aria-describedby={hintId}
            rows={3}
            spellCheck={false}
            value={input}
            disabled={pending || exportingBundle}
            onChange={(event) => {
              if (approved) stopSchedule(approved, 'changed');
              setInputOverride(event.target.value);
            }}
            className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          />
          {builtInChecks == null && <p role="status" className="text-xs text-muted-foreground">
            {builtInChecks === undefined ? copy.loadingDefaults : copy.defaultsUnavailable}
          </p>}
          <Disclosure id={hintId} className="rounded-lg border bg-muted/40 px-3 py-2 text-xs" triggerClassName="font-medium text-[var(--accent-text)]"
            title={locale === 'ko' ? 'SIP 판정 규칙과 입력 예시' : 'SIP check syntax and examples'}>
            <ScenarioTestRuleHint id={`${hintId}-rules`} className="mt-2 max-h-52 overflow-y-auto overscroll-contain pr-2 leading-5" />
          </Disclosure>
          <label htmlFor={gateId} className="text-sm font-medium">{copy.gates}</label>
          <Input
            id={gateId}
            spellCheck={false}
            placeholder="asr>=99,p95<=300,loss<=1,mos>=4,problems<=0"
            disabled={pending || exportingBundle}
            value={gate}
            onChange={(event) => {
              if (approved) stopSchedule(approved, 'changed');
              setGate(event.target.value);
            }}
            className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          />
          <p className="text-xs text-muted-foreground">{copy.ciBundleHint}</p>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {usesRegisterProfile && <ProfileChip className="mr-auto" scenarioId={scenarioId} />}
            <Button type="button" variant="outline" size="sm" disabled={!canRun} onClick={() => void exportBundle()}>
              <Download aria-hidden="true" /> {copy.exportCIBundle}
            </Button>
            <Button type="submit" size="sm" disabled={!canRun}>
              <Play aria-hidden="true" /> {copy.run}
            </Button>
          </div>
        </form>
        {!active && onPrepareSchedule && <div className="operator-panel p-4">
          <ScenarioTestSchedule canRun={canRun} scenarioId={scenarioId} scenarioName={scenarioName} loadProfile={loadProfile} input={input} gate={gate} prepare={onPrepareSchedule} />
        </div>}
        </div>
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
      <FailureDiagnosis verdict={result} ladder={{ callIds, onShowCall }} log={logRunId ? { runId: logRunId } : undefined} />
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
                : `${threshold.actual.toLocaleString(undefined, { maximumFractionDigits: 2 })}${gateUnit(threshold.metric)}`}</span>
            </li>
          ))}
        </ul>
      )}
      <ProtocolCheckResults result={result} callIds={callIds} onShowCall={onShowCall} logRunId={logRunId} />
      <CallCheckResults checks={result.callChecks} stopped={stopped} ladder={{ callIds, onShowCall }} logRunId={logRunId} />
      {result.checks.map((check, index) => (
        <Disclosure key={`${check.method}=${check.code}:${index}:${check.passed}`} defaultOpen={!check.passed} className="rounded-md border border-border bg-card"
          triggerClassName="px-3 py-2 text-sm" title={<span>
            <span className={cn('mr-2 font-semibold', !check.passed && 'text-destructive')}>
              {check.passed ? copy.passed : stopped ? copy.notMet : copy.failed}
            </span>
            <code>{check.method} {check.code}</code>
            <span className="ml-2 text-muted-foreground">{copy.observed}: {check.observedCodes.join(', ') || copy.noResponse}</span>
          </span>}>
          <div className="border-t border-border px-3 py-2">
            {(result.evidence[check.method] ?? []).length > 0 ? (
              <ul className="divide-y divide-border text-xs">
                {result.evidence[check.method]?.map((message) => (
                  <li key={`${message.direction}:${message.code}`} className="grid gap-1 py-2 sm:grid-cols-[4.5rem_minmax(8rem,1fr)_minmax(0,2fr)]">
                    <span className="text-muted-foreground">{message.direction === 'sent' ? copy.sent : copy.received}</span>
                    <code className="break-words">{message.code ? `${message.code} ${message.reason}`.trim() : `${check.method} ${copy.request}`}</code>
                    <div className="min-w-0 break-all text-muted-foreground">
                      {message.callId && (callIds.has(message.callId)
                        ? <Button type="button" variant="link" size="custom" className="inline max-w-full text-left font-mono text-xs whitespace-normal break-all text-primary underline underline-offset-2" onClick={() => { if (message.callId) onShowCall(message.callId); }}>{message.callId}</Button>
                        : <code>{message.callId}</code>)}
                      <RunLogCallLink runId={logRunId} sipCallId={message.callId} />
                      {(message.instance || message.time) && <div>{[message.instance, message.time].filter(Boolean).join(' · ')}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-muted-foreground">{copy.noEvidence}</p>}
          </div>
        </Disclosure>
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
                    <Button type="button" variant="link" size="custom" className="inline max-w-full text-left font-mono text-xs whitespace-normal break-all text-primary underline underline-offset-2"
                      onClick={() => onShowCall(problem.callId!)}>{problem.callId}</Button>
                  ) : <code className="break-all text-muted-foreground">{problem.callId}</code>)}
                  <RunLogCallLink runId={logRunId} sipCallId={problem.callId} />
                </div>
                <p className="break-words">{problem.problem}</p>
                {problem.example && <p className="break-words font-mono text-muted-foreground">{problem.example}</p>}
                {problem.raw && (
                  <Disclosure triggerClassName="text-muted-foreground" title={problem.rewritten ? copy.protocolShowRewritten : copy.protocolShowMessage}>
                    <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-[11px]">{problem.raw}</pre>
                  </Disclosure>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
