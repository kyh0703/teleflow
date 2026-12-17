import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Activity,
  ArrowLeft,
  AudioLines,
  Check,
  Clock3,
  Columns2,
  Cpu,
  Gauge,
  Grid2X2,
  List,
  ListTree,
  Logs,
  PhoneCall,
  Square,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getEffectiveCallId } from '@/features/execution/components/execution-timeline-model';
import { PoolLoadMonitor, type PoolLoadSample } from '@/features/execution/components/pool-load-monitor';
import { poolLoadCopy } from '@/features/execution/components/pool-load-messages';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { logApi } from '@/features/logs/api';
import { findPreviousRun } from '@/features/logs/previous-runs';
import { compareRunLogs, openRunLog } from '@/features/logs/store/run-log-store';
import { callSummary } from '@/features/phone/operator-health';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { cn } from '@/lib/utils';
import {
  ControlPool,
  SetPoolLoad,
  StopMonitoredTest,
} from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { DeskIssues, DeskSystem, DeskTimeline, Signals } from './live-desk-panels';
import { CallsTable, DnTable, MediaTable } from './live-desk-tables';
import { DnHeatmap } from './dn-heatmap';
import { GroupOverview } from './live-desk-groups';
import { groupIncidents } from './incidents';
import { recordingTarget, type TraceLeg } from './live-desk-model';
import { useLiveDesk, type DeskRunProps, type LiveSnapshot } from './use-live-desk';

const frame = 'mx-auto w-full max-w-[1360px] px-4 @min-[60rem]/desk:px-7';
const LoadMonitor = memo(PoolLoadMonitor);
const views = [
  ['monitor', Gauge, '개요', 'Overview'],
  ['dn', Users, 'DN 상태', 'DN status'],
  ['calls', PhoneCall, '통화', 'Calls'],
  ['issues', TriangleAlert, '이상 감지', 'Issues'],
  ['sip', ListTree, 'SIP 흐름도', 'SIP ladder'],
  ['rtp', AudioLines, 'RTP', 'RTP'],
  ['system', Cpu, '시스템', 'System'],
] as const;
type View = (typeof views)[number][0];
type LiveDeskProps = DeskRunProps & { name: string; registrationOnly?: boolean; onBack: () => void };

function Elapsed({ start, end, running }: { start: number; end?: number; running: boolean }) {
  const {
    messages: { consoleInspector },
  } = useI18n();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  const seconds = Math.max(0, Math.floor(((end ?? now) - start) / 1000));
  const stamp = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  return (
    <span
      className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground"
      title={consoleInspector.elapsed}
    >
      <Clock3 className="size-3.5" aria-hidden />
      {stamp}
    </span>
  );
}

function Readings({
  state,
  groups,
  outcome,
  onView,
  incidentCount,
}: {
  state: LiveSnapshot;
  groups: DeskRunProps['groups'];
  incidentCount: number;
  outcome?: DeskRunProps['outcome'];
  onView: (view: View) => void;
}) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const totals = useMemo(() => {
    let attempts = 0,
      answered = 0,
      connected = 0,
      failed = 0;
    const hasUas = groups.some(g => g.role === 'uas');
    const receiving = hasUas && !groups.some(g => g.role === 'uac');
    let measured = false;
    for (const series of state.history.values()) {
      const sample = series.at(-1)!;
      failed += sample.failed + (sample.timedOut ?? 0);
      if (receiving) {
        measured = true;
        attempts += sample.started;
        answered += sample.succeeded ?? 0;
        connected += sample.active;
      } else if (sample.loadMeasured && sample.invites != null && sample.answered != null && sample.connected != null) {
        measured = true;
        attempts += sample.invites;
        answered += sample.answered;
        connected += sample.connected;
      }
    }
    return measured ? { attempts, answered, connected, failed, receiving, mixed: hasUas && !receiving } : undefined;
  }, [groups, state.history]);
  const metrics = outcome?.result.metrics;
  const recent = useMemo(
    () => (!totals && !metrics && state.calls.length ? callSummary(state.calls) : undefined),
    [totals, metrics, state.calls],
  );
  const count = (n?: number) => n?.toLocaleString(locale) ?? '—';
  const outbound = totals?.mixed ? 'UAC · ' : '';
  const numbers: { view: View; label: string; value: string; detail?: string; tone?: string; hint?: string }[] = [
    {
      view: 'dn',
      label: ko ? '등록 확인 DN' : 'DNs confirmed',
      value: state.registrations ? count(state.confirmed) : '—',
      detail: state.registrations && state.lines.length ? `/ ${count(state.lines.length)}` : '',
      tone: state.confirmed ? 'text-[var(--flow-success-text)]' : '',
      hint: ko
        ? '등록 해제는 제외하고 이번 실행에서 REGISTER 성공 응답을 확인한 DN 수입니다.'
        : 'Distinct DNs with a confirmed REGISTER during this run, excluding unregister requests.',
    },
    {
      view: 'calls',
      label: totals?.receiving ? (ko ? '수신' : 'Accepted') : recent ? (ko ? '최근 발신 INVITE' : 'Recent INVITEs') : 'INVITE TX',
      value: count(totals?.attempts ?? metrics?.attempted ?? recent?.attempts),
    },
    {
      view: 'calls',
      label: totals?.receiving ? (ko ? '성공' : 'Succeeded') : recent ? (ko ? '최근 응답' : 'Recent answers') : outbound + poolLoadCopy[locale].answered,
      value: count(totals?.answered ?? metrics?.answered ?? recent?.answered),
      tone: 'text-[var(--flow-success-text)]',
    },
    {
      view: 'sip',
      label: 'SIP TX / RX',
      value: count(state.sent),
      detail: `/ ${count(state.received)}`,
      tone: 'text-[var(--accent-text)]',
    },
    totals
      ? {
          view: 'calls',
          label: totals.receiving ? poolLoadCopy[locale].labels.active : outbound + poolLoadCopy[locale].sessions,
          value: count(totals.connected),
        }
      : { view: 'rtp', label: ko ? '최근 RTP 구간' : 'Recent RTP legs', value: count(Object.keys(state.tracks).length) },
    {
      view: 'issues',
      label: totals ? (ko ? '실패 구간 · 시간 초과' : 'Failed legs / timeout') : ko ? '최근 이상 기록' : 'Recent issues',
      value: count(totals?.failed ?? incidentCount),
      tone: (totals?.failed ?? incidentCount) > 0 ? 'text-destructive' : '',
    },
  ];
  return (
    <div className="operator-panel grid grid-cols-2 gap-px overflow-hidden bg-border @min-[28rem]/desk:grid-cols-3 @min-[58rem]/desk:grid-cols-6">
      {numbers.map((item) => (
        <Button
          type="button"
          variant="ghost"
          size="custom"
          key={item.label}
          className="min-w-0 flex-col items-start justify-between gap-1 rounded-none bg-card px-3 py-2.5 text-left whitespace-normal hover:bg-muted focus-visible:ring-inset"
          title={item.hint}
          onClick={() => onView(item.view)}
        >
          <span className="text-xs font-medium text-muted-foreground">{item.label}</span>
          <span
            className={cn(
              'flex w-full flex-wrap items-baseline gap-x-1.5 font-mono text-xl font-semibold tracking-tight wrap-anywhere',
              item.tone,
            )}
          >
            {item.value}
            {item.detail && <span className="text-sm font-medium text-muted-foreground">{item.detail}</span>}
          </span>
        </Button>
      ))}
    </div>
  );
}

function ComparePrevious({ runId }: { runId: string }) {
  const ko = useI18n().locale === 'ko';
  const previous = useMutation({
    mutationFn: async () => findPreviousRun(await logApi.getRun(runId)),
  }, queryClient);
  return (
    <>
      <Button type="button" size="sm" variant="outline" className="text-xs" disabled={previous.isPending}
        onClick={() => previous.mutate(undefined, {
          onSuccess: base => {
            if (base) void compareRunLogs({ baseRunId: base.id, otherRunId: runId });
          },
        })}>
        <Columns2 aria-hidden />
        {ko ? '이전 실행과 비교' : 'Compare with previous'}
      </Button>
      {previous.isSuccess && !previous.data && (
        <span role="status" className="text-xs text-muted-foreground">
          {ko ? '이름이 같은 이전 실행이 없습니다.' : 'No earlier run with this name.'}
        </span>
      )}
      {previous.isError && (
        <span role="alert" className="text-xs text-destructive">
          {ko ? '이전 실행을 찾지 못했습니다. 로그에서 확인해 주세요.' : 'Could not find the previous run. Check run logs.'}
        </span>
      )}
    </>
  );
}

function Verdict({ outcome, onIssues }: { outcome: NonNullable<DeskRunProps['outcome']>; onIssues: () => void }) {
  const {
    locale,
    messages: {
      consoleInspector: { rtp },
      scenarioTest,
    },
  } = useI18n();
  const { metrics, checks, passed, execution } = outcome.result;
  const stopped = execution === 'stopped';
  const values = [
    ['ASR', metrics?.asr, '%'],
    ['P95', metrics?.p95, ' ms'],
    [rtp.loss, metrics?.rtp?.lossPercent, '%'],
    [rtp.jitter, metrics?.rtp?.jitterMs, ' ms'],
    [rtp.mos, metrics?.rtp?.mos, ''],
  ] as const;
  return (
    <section
      className="operator-panel flex flex-wrap items-center gap-x-5 gap-y-2 px-3 py-2.5 text-xs"
      aria-label={scenarioTest.result}
    >
      <h2 className="font-semibold">{scenarioTest.result}</h2>
      {!stopped &&
        checks?.map((check, i) => (
          <span
            key={i}
            className={cn(
              'inline-flex items-center gap-1 font-mono',
              check.passed ? 'text-[var(--flow-success-text)]' : 'text-destructive',
            )}
          >
            {check.passed ? (
              <Check className="size-3.5" aria-label={scenarioTest.passed} />
            ) : (
              <X className="size-3.5" aria-label={scenarioTest.failed} />
            )}
            {redactSip(check.method)} {check.code}
          </span>
        ))}
      <dl className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {values.map(
          ([name, value, unit]) =>
            value != null && (
              <div key={name} className="flex items-baseline gap-1.5">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="font-mono font-semibold">
                  {value.toFixed(2)}
                  {unit}
                </dd>
              </div>
            ),
        )}
      </dl>
      {outcome.historyError && <span className="text-destructive">{scenarioTest.historySaveError}</span>}
      {!passed && !stopped && (
        <Button type="button" size="xs" variant="outline" className="ml-auto text-destructive" onClick={onIssues}>
          <TriangleAlert aria-hidden />
          {locale === 'ko' ? '실패 원인 보기' : 'Inspect failure'}
        </Button>
      )}
    </section>
  );
}

export function LiveDesk(props: LiveDeskProps) {
  const { name, runId, groups, pending, outcome, startError, onBack } = props;
  const {
    locale,
    messages: { scenarioTest, consoleInspector, runLogs, monitor },
  } = useI18n();
  const ko = locale === 'ko';
  const state = useLiveDesk(props);
  const latest = useRef(state);
  useLayoutEffect(() => {
    latest.current = state;
  }, [state]);
  const recording = useMemo(
    () => recordingTarget(state.calls, state.tracks, state.logRunId),
    [state.calls, state.tracks, state.logRunId],
  );
  const incidents = useMemo(() => groupIncidents(state.issues, state.tracks, state.quality), [state.issues, state.tracks, state.quality]);
  const [view, setView] = useState<View>('monitor');
  const [heatmap, setHeatmap] = useState(true);
  const [target, setTarget] = useState<{ id: string; quality: boolean; leg?: TraceLeg }>();
  const [requested, setRequested] = useState<ReadonlyMap<string, PoolLoadSample>>(() => new Map());
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const running = pending && state.finishedAt == null;
  const active = running && !stopping;
  const stopped = outcome?.result.execution === 'stopped';
  const failed = !!startError || (outcome && !stopped && !outcome.result.passed);
  const controlled = groups.some(group => group.role);
  const canControl = active && (!controlled || (state.started && groups.every(({ id }) => {
    const phase = state.registrationStates.get(id)?.newState;
    return (!phase || phase === 'completed') && !state.groupRegistrations.get(id)?.failed;
  })));
  const registrationError = startError || (outcome?.result.error?.includes(' register ') ? outcome.result.error : undefined);
  const authRejected = registrationError && (
    /\b(?:unauthorized|forbidden|authentication)\b|(?:SIP(?:\/2\.0)?|:)\s*(?:401|403|407)\b/i.test(registrationError) ||
    incidents.some(item => item.kind === 'registration' && [401, 403, 407].includes(item.response?.sipMessage?.responseCode ?? 0))
  );
  const status = pending
    ? stopping
      ? ko
        ? '중지 중'
        : 'Stopping'
      : !running
        ? ko
          ? '결과 정리 중'
          : 'Finishing'
        : state.started
          ? scenarioTest.running
          : ko
            ? '준비 중'
            : 'Starting'
    : stopped
      ? scenarioTest.stopped
      : failed
        ? scenarioTest.failed
        : outcome
          ? scenarioTest.passed
          : consoleInspector.status.completed;
  const pools = useMemo(
    () =>
      Array.from(state.history.keys()).flatMap((id) => {
        const group = groups.find((group) => group.id === id);
        if (group?.role === 'uas') return [];
        const label = group
          ? group.startDn === group.endDn
            ? group.startDn
            : `${group.startDn}–${group.endDn}`
          : redactSip(id);
        return { id, label };
      }),
    [groups, state.history],
  );
  const apply = useCallback(
    (poolId: string, cps: number, concurrency: number) => SetPoolLoad(runId, poolId, cps, concurrency),
    [runId],
  );
  const control = useCallback(async (poolId: string, action: string, value: number) => {
    const sample = action === 'resume' && latest.current.history.get(poolId)?.at(-1);
    if (sample) setRequested(current => new Map(current).set(poolId, sample));
    try {
      await ControlPool(runId, poolId, action, value);
    } catch (cause) {
      if (sample) setRequested(current => {
        const next = new Map(current);
        next.delete(poolId);
        return next;
      });
      throw cause instanceof Error ? cause : new Error(String(cause));
    }
  }, [runId]);
  const showTrace = useCallback((id: string, quality = false, leg?: TraceLeg) => {
    const { calls, registers, logRunId } = latest.current;
    if (logRunId) {
      const match = (log: LiveSnapshot['calls'][number]) =>
        (!leg || log.instanceId === leg.instanceId) && getEffectiveCallId(log) === id;
      const retained = leg?.registration ? registers.some(match) : calls.some(match) || (!leg && registers.some(match));
      if (!retained) {
        openRunLog({ runId: logRunId, sipCallId: id });
        return;
      }
    }
    setTarget({ id, quality, leg });
    setView('sip');
  }, []);
  function switchView(next: View) {
    setTarget(undefined);
    setView(next);
  }
  async function stop() {
    if (!active) return;
    setStopping(true);
    setError('');
    try {
      await StopMonitoredTest(runId);
    } catch (cause) {
      setStopping(false);
      setError(redactSip(cause instanceof Error ? cause.message : String(cause)));
    }
  }

  const panel = { state, running, onTrace: showTrace };
  const table = view === 'dn' || view === 'calls' || view === 'rtp' || (view === 'monitor' && props.registrationOnly);
  return (
    <section
      aria-label={monitor.title}
      className="operator-surface @container/desk flex h-full min-h-0 min-w-0 flex-col text-[13px] text-foreground tabular-nums"
    >
      <header className="operator-bar shrink-0">
        <div className={cn(frame, 'flex flex-wrap items-center gap-2 py-2.5')}>
          {!pending && (
            <Button type="button" size="sm" variant="outline" className="text-xs" onClick={onBack}>
              <ArrowLeft aria-hidden />
              {ko ? '시험 설정' : 'Back to setup'}
            </Button>
          )}
          <h1 className="mr-auto flex min-w-0 flex-1 basis-40 items-center gap-2 text-[15px] font-semibold tracking-tight">
            <Activity className="size-4 shrink-0 text-[var(--accent-text)]" aria-hidden />
            <span className="truncate" title={redactSip(name)}>
              {redactSip(name)}
            </span>
          </h1>
          <Badge
            role="status"
            variant="secondary"
            className={cn(
              'gap-1.5 px-2 py-1',
              failed
                ? 'bg-[var(--flow-failure-bg)] text-destructive'
                : stopped || stopping
                  ? 'text-muted-foreground'
                  : 'bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]',
            )}
          >
            <span className="size-1.5 rounded-full bg-current" aria-hidden />
            {status}
          </Badge>
          {state.firstAt != null && <Elapsed start={state.firstAt} end={state.finishedAt} running={running} />}
          {recording && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-xs text-[var(--accent-text)]"
              onClick={() =>
                recording.runId
                  ? openRunLog({ runId: recording.runId, sipCallId: recording.callId })
                  : showTrace(recording.callId)
              }
            >
              <AudioLines aria-hidden />
              {ko ? '녹취 듣기' : 'Listen to recording'}
            </Button>
          )}
          {!pending && state.logRunId && <ComparePrevious runId={state.logRunId} />}
          {state.logRunId && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-xs"
              title={runLogs.openRun}
              aria-label={runLogs.openRun}
              onClick={() => openRunLog({ runId: state.logRunId })}
            >
              <Logs aria-hidden />
              <span className="@max-[42rem]/desk:sr-only">{monitor.logs}</span>
            </Button>
          )}
          {pending && (
            <Button type="button" variant="destructive" size="sm" disabled={!active} onClick={() => void stop()}>
              <Square className="size-3" fill="currentColor" aria-hidden />
              {scenarioTest.stop}
            </Button>
          )}
        </div>
        {error && running && (
          <p role="alert" className={cn(frame, 'pb-2 text-xs wrap-anywhere text-destructive')}>
            {error}
          </p>
        )}
        <nav aria-label={monitor.title} className={cn(frame, 'flex items-center gap-1 overflow-x-auto')}>
          {views.map(([key, Icon, labelKo, labelEn]) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant="ghost"
              aria-pressed={view === key}
              className="h-9 rounded-b-none border-b-2 border-transparent text-xs font-semibold text-muted-foreground focus-visible:ring-inset aria-pressed:border-primary aria-pressed:bg-accent/60 aria-pressed:text-[var(--accent-text)]"
              onClick={() => switchView(key)}
            >
              <Icon aria-hidden className="size-3.5" />
              {ko ? labelKo : labelEn}
              {key === 'dn' && state.lines.length > 0 && (
                <span className="font-mono text-[11px] text-muted-foreground">
                  {state.lines.length.toLocaleString(locale)}
                </span>
              )}
              {key === 'issues' && (!!incidents.length || failed) && (
                <span className="rounded-md bg-destructive/10 px-1.5 py-0.5 font-mono text-[11px] text-destructive">
                  {incidents.length || '!'}
                </span>
              )}
            </Button>
          ))}
        </nav>
      </header>
      <div key={view} className="min-h-0 flex-1 overflow-auto">
        <div
          className={cn(
            frame,
            'py-3',
            table
              ? 'flex h-full min-h-80 flex-col gap-3 [&>section:last-child]:flex-1'
              : view === 'sip'
                ? 'h-full'
                : 'grid gap-3',
          )}
        >
          {view === 'monitor' && (
            <>
              {registrationError && (
                <div role="alert" className="operator-panel grid shrink-0 gap-1 border-destructive/30 px-4 py-3 text-xs">
                  <strong className="wrap-anywhere text-destructive">{redactSip(registrationError)}</strong>
                  {authRejected && (
                    <p>{ko ? '시험 설정에서 해당 DN의 인증 ID와 비밀번호, PBX 등록 권한을 확인한 뒤 다시 실행하세요.'
                      : 'Return to setup to check the DN’s auth ID, password and PBX registration permissions before retrying.'}</p>
                  )}
                </div>
              )}
              {outcome && <Verdict outcome={outcome} onIssues={() => switchView('issues')} />}
              {!props.registrationOnly && (
                <Readings state={state} groups={groups} outcome={outcome} onView={switchView} incidentCount={incidents.length} />
              )}
              {groups.length > 0 && (controlled || props.registrationOnly || !state.history.size) && (
                <GroupOverview {...panel} groups={groups} registrationOnly={props.registrationOnly} active={canControl}
                  requested={requested} incidents={incidents} onControl={control} onIssues={() => switchView('issues')} />
              )}
              {props.registrationOnly && <DnTable {...panel} />}
            </>
          )}
          {view === 'monitor' && !props.registrationOnly && (
            <>
              {pools.length ? (
                <LoadMonitor
                  history={state.history}
                  pools={pools}
                  running={running}
                  onApply={canControl ? apply : undefined}
                  onControl={canControl ? control : undefined}
                  onShowCall={showTrace}
                />
              ) : (
                <div
                  className={cn(
                    'grid min-w-0 items-start gap-3',
                    state.sent + state.received > 0 && '@min-[64rem]/desk:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]',
                  )}
                >
                  <DeskTimeline state={state} running={running} compact />
                  <Signals state={state} />
                </div>
              )}
            </>
          )}
          {view === 'dn' && (
            <>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold tracking-tight">{ko ? '단말 상태' : 'Endpoint status'}</h2>
                <div
                  role="group"
                  aria-label={ko ? 'DN 표시 방식' : 'DN view'}
                  className="flex gap-0.5 rounded-lg border bg-muted p-0.5"
                >
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs text-muted-foreground aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-xs"
                    aria-pressed={heatmap}
                    onClick={() => setHeatmap(true)}
                  >
                    <Grid2X2 aria-hidden />
                    {ko ? '히트맵' : 'Heatmap'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs text-muted-foreground aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-xs"
                    aria-pressed={!heatmap}
                    onClick={() => setHeatmap(false)}
                  >
                    <List aria-hidden />
                    {ko ? '목록' : 'List'}
                  </Button>
                </div>
              </div>
              {heatmap ? (
                <DnHeatmap
                  lines={state.lines}
                  pools={groups}
                  tracks={state.tracks}
                  now={state.finishedAt}
                  running={running}
                  onTrace={showTrace}
                />
              ) : (
                <DnTable {...panel} />
              )}
            </>
          )}
          {view === 'calls' && <CallsTable {...panel} />}
          {view === 'issues' && <DeskIssues state={state} groups={groups} outcome={outcome} onTrace={showTrace} incidents={incidents} />}
          {view === 'sip' && (
            <DeskTimeline key={target?.id} state={state} running={running} selected={target?.id} quality={target?.quality} leg={target?.leg} />
          )}
          {view === 'rtp' && <MediaTable {...panel} />}
          {view === 'system' && <DeskSystem {...panel} />}
        </div>
      </div>
    </section>
  );
}
