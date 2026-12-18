import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { toast } from 'sonner';
import { StopScenario } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { Activity, CircleCheck, CircleDashed, CircleStop, CircleX, FolderTree, ListChecks, ListTree, Logs } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatTime } from '@/features/execution/components/execution-timeline-model';
import { redactSip } from '@/features/execution/lib/redact-sip';
import {
  useExecutionActionLogs,
  useExecutionActiveScenarioId,
  useExecutionCallMessages,
  useExecutionInstanceStates,
  useExecutionLastRunResult,
  useExecutionNodeStates,
  useExecutionRegisterMessages,
  useExecutionScenarioError,
  useExecutionSipMessages,
  useExecutionStatus,
  useExecutionStore,
} from '@/features/execution/store/execution-store';
import {
  useWorkspaceLastOpenedScenarioId,
  useWorkspaceLastOpenedScenarioName,
  useWorkspacePanelActions,
} from '@/layouts/store/workspace-panel-store';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { CallBoard } from './call-board';
import { PbxMonitorPanel } from '@/features/phone/pbx-monitor-panel';
import { summarizeSteps, summarizeTraffic, type Progress } from './monitor-model';
import { DialogTraffic, SignalDistribution, TrafficSummary } from './sip-traffic';
import { SipTimeline } from '../execution/components/execution-timeline';

const stepStyles = {
  failed: { icon: CircleX, tone: 'text-destructive', bar: 'bg-destructive' },
  running: { icon: Activity, tone: 'text-[var(--accent-text)]', bar: 'bg-primary' },
  pending: { icon: CircleDashed, tone: 'text-muted-foreground', bar: 'bg-muted-foreground/50' },
  completed: { icon: CircleCheck, tone: 'text-[var(--flow-success-text)]', bar: 'bg-[var(--flow-success)]' },
};
const runStyles = {
  ...stepStyles,
  idle: stepStyles.pending,
  stopped: { icon: CircleStop, tone: 'text-muted-foreground' },
};
const stepStatuses = ['failed', 'running', 'pending', 'completed'] as const;

function NodeProgress({ progress, running }: { progress: Progress; running: boolean }) {
  const { messages: { monitor: copy, consoleInspector } } = useI18n();
  const { counts, steps } = progress;
  const labels = {
    ...consoleInspector.status,
    pending: copy.pending,
    running: running ? consoleInspector.status.running : copy.unfinished,
  };
  return (
    <section className="operator-panel min-w-0 overflow-hidden" aria-label={copy.progress}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <h2 className="operator-section-title flex items-center gap-2">
          <ListChecks aria-hidden="true" className="size-4 text-muted-foreground" />{copy.progress}
        </h2>
        {steps.length > 0 && <span className="text-xs text-muted-foreground">{formatMessage(copy.observed, { count: steps.length })}</span>}
      </div>
      {steps.length === 0 ? <p className="border-t p-4 text-muted-foreground">{running ? copy.waitingSteps : copy.noSteps}</p> : (
        <>
          <div className="space-y-2 px-4 pb-3">
            <div className="flex h-1.5 gap-px overflow-hidden rounded-sm" aria-hidden="true">
              {stepStatuses.map((status) => counts[status] > 0 && (
                <span key={status} className={stepStyles[status].bar} style={{ flexGrow: counts[status] }} />
              ))}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium">
              {stepStatuses.map((status) => counts[status] > 0 && (
                <span key={status} className={stepStyles[status].tone}>{labels[status]} {counts[status]}</span>
              ))}
            </div>
          </div>
          <ol aria-label={copy.progress} className="max-h-72 divide-y overflow-y-auto border-t">
            {steps.map(({ id, registration, state, title, detail }) => {
              const { icon: Icon, tone } = stepStyles[state.status];
              const { startedAt, completedAt } = state;
              const eventTime = completedAt ?? startedAt;
              const duration = startedAt != null && completedAt != null && completedAt >= startedAt ? completedAt - startedAt : null;
              return (
                <li key={`${registration ? 'register' : 'node'}:${id}`}
                  className={cn('flex items-center justify-between gap-3 px-4 py-2', state.status === 'failed' && 'bg-[var(--flow-failure-bg)]')}>
                  <div className="min-w-0">
                    <p className={cn('font-medium', state.status === 'failed' ? '[overflow-wrap:anywhere]' : 'truncate')} title={title}>{title}</p>
                    {detail && <p className="truncate text-xs text-muted-foreground" title={detail}>{detail}</p>}
                  </div>
                  <div className="shrink-0 text-right">
                    <span className={cn('flex items-center justify-end gap-1.5 text-xs font-medium', tone)}>
                      <Icon aria-hidden="true" className="size-3.5" />{labels[state.status]}
                    </span>
                    {eventTime != null && (
                      <span className="text-xs text-muted-foreground" title={formatTime(eventTime)}>
                        {duration != null ? `${duration} ms` : formatTime(eventTime)}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}

interface ExecutionMonitorProps {
  onOpenScenarios?: () => void;
  scenarios?: readonly { id: string; name: string }[];
}

export function ExecutionMonitor({ onOpenScenarios, scenarios }: ExecutionMonitorProps) {
  const { locale, messages: { monitor: copy, consoleInspector, workspace, scenarioTest } } = useI18n();
  const [stopping, setStopping] = useState(false);
  async function stop() {
    setStopping(true);
    try {
      await StopScenario();
    } catch (error) {
      toast.error(redactSip(String(error)));
    } finally {
      setStopping(false);
    }
  }
  const { showExecutionLog, showExecutionTimeline } = useWorkspacePanelActions();
  const activeId = useExecutionActiveScenarioId();
  const runId = useExecutionStore((s) => s.logRunId);
  const lastOpenedId = useWorkspaceLastOpenedScenarioId();
  const lastOpenedName = useWorkspaceLastOpenedScenarioName();
  const status = useExecutionStatus();
  const result = useExecutionLastRunResult();
  const error = useExecutionScenarioError();
  const liveNodes = useExecutionNodeStates();
  const liveInstances = useExecutionInstanceStates();
  const logs = useExecutionActionLogs();
  const registers = useExecutionRegisterMessages();
  const calls = useExecutionCallMessages();
  const sip = useExecutionSipMessages();
  const running = status === 'running';
  const snapshot = running || status === 'stopped' ? null : result;
  const outcome = status === 'idle' && snapshot ? snapshot.outcome : status;
  const scenarioId = running ? activeId : snapshot?.scenarioId;
  const matched = useMemo(() => scenarios?.find(({ id }) => id === scenarioId), [scenarios, scenarioId]);
  const scenario = matched?.name ?? (scenarioId && scenarioId === lastOpenedId && lastOpenedName ? lastOpenedName : scenarioId);
  const { icon: StatusIcon, tone } = runStyles[outcome];
  const runLabel = status === 'idle' && snapshot
    ? consoleInspector.status[snapshot.outcome === 'failed' ? 'lastFailed' : 'lastCompleted']
    : consoleInspector.status[status];
  const reason = outcome === 'failed' && (error || snapshot?.failureReason);
  const nodes = snapshot?.nodeStates ?? liveNodes;
  const instances = snapshot?.instanceStates ?? liveInstances;
  const progress = useMemo(() => summarizeSteps(nodes, instances, logs), [nodes, instances, logs]);
  const traffic = useMemo(() => summarizeTraffic(registers, calls, sip), [registers, calls, sip]);
  const empty = outcome === 'idle' && !progress.steps.length && !logs.length && !traffic.total;
  const finished = useMemo(() => snapshot && new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
  }).format(snapshot.finishedAt), [locale, snapshot]);

  const runKey = runId ?? scenarioId ?? 'idle';
  return (
    <div className="operator-surface @container/monitor flex h-full min-h-0 flex-col text-[13px] leading-5 text-foreground tabular-nums">
      <header className="operator-bar shrink-0">
        <div className="mx-auto flex w-full max-w-[1360px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 @min-[45rem]/monitor:px-5">
          <div className="min-w-0 flex-1 @max-[43rem]/monitor:basis-full">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
                <Activity aria-hidden className="size-4 text-[var(--accent-text)]" />{copy.title}
              </h1>
              <span role="status" className={cn('inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium', tone,
                outcome === 'failed' ? 'bg-[var(--flow-failure-bg)]' : outcome === 'completed' ? 'bg-[var(--flow-success-bg)]' : running ? 'bg-accent' : 'bg-muted')}>
                <StatusIcon aria-hidden className="size-3.5" />{runLabel}
              </span>
            </div>
            {(scenario || finished) && (
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                {matched ? <Link className="truncate font-medium text-[var(--accent-text)] hover:underline" to="/flow/$id" params={{ id: matched.id }} search={{ name: matched.name }} title={workspace.openEditor}>{redactSip(matched.name)}</Link>
                  : scenario && <span className="truncate font-medium text-foreground" title={redactSip(scenarioId ?? '')}>{redactSip(scenario)}</span>}
                {finished && <span>{formatMessage(copy.finished, { time: finished })}</span>}
              </div>
            )}
          </div>
          {!empty && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={showExecutionLog}>
                <Logs aria-hidden="true" />{copy.logs}
                {logs.length > 0 && <span className="text-xs text-muted-foreground">{logs.length}</span>}
                {progress.errors > 0 && <span className="text-xs text-destructive">{formatMessage(consoleInspector.errors, { count: progress.errors })}</span>}
              </Button>
              <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" onClick={() => showExecutionTimeline()}>
                <ListTree aria-hidden="true" />{copy.ladder}
              </Button>
              {running && <Button type="button" size="sm" variant="destructive" disabled={stopping} onClick={stop}>
                <CircleStop aria-hidden="true" />{scenarioTest.stop}
              </Button>}
            </div>
          )}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-[1360px] grid-cols-1 gap-3 p-3 pb-6 @min-[45rem]/monitor:px-5 @min-[45rem]/monitor:pt-4">
          {(reason || snapshot?.failedNodeId) && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-[var(--flow-failure-bg)] px-4 py-2.5 text-destructive">
              <CircleX aria-hidden className="mt-0.5 size-4 shrink-0" />
              <div className="[overflow-wrap:anywhere]">
                {reason && <p className="font-medium">{redactSip(reason)}</p>}
                {snapshot?.failedNodeId && <p>{formatMessage(copy.failedNode, { node: redactSip(snapshot.failedNodeId) })}</p>}
              </div>
            </div>
          )}
          {running && <PbxMonitorPanel hideEmpty />}
          <CallBoard
            key={runKey}
            runId={runId}
            streams={traffic.streams}
            instances={instances}
            logs={logs}
            scenarioId={activeId}
            running={running}
            finishedAt={snapshot?.finishedAt}
            emptyState={empty && (
              <section className="operator-panel mx-auto mt-[8vh] flex w-full max-w-md flex-col items-center gap-3 px-6 py-7 text-center">
                <Activity aria-hidden className="size-6 text-[var(--accent-text)]" />
                <div className="space-y-1">
                  <h2 className="text-base font-semibold tracking-tight">{copy.emptyTitle}</h2>
                  <p className="text-sm leading-5 text-muted-foreground">{copy.emptyHint}</p>
                </div>
                {onOpenScenarios && <Button className="mt-1" type="button" onClick={onOpenScenarios}>
                  <FolderTree aria-hidden />{copy.openScenarios}
                </Button>}
              </section>
            )}
          />
          {!empty && <>
            <section aria-label={copy.ladder} className="operator-panel min-w-0 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
                <h2 className="operator-section-title flex items-center gap-2">
                  <ListTree aria-hidden className={cn('size-4', running ? 'text-[var(--accent-text)]' : 'text-muted-foreground')} />
                  {running ? copy.liveLadder : copy.ladder}
                </h2>
                {traffic.total > 0 && <TrafficSummary traffic={traffic} />}
              </div>
              <div className={cn('flex min-w-0 flex-col', traffic.total
                ? 'h-[clamp(30rem,62vh,38rem)] @min-[35rem]/monitor:h-[clamp(24rem,54vh,38rem)]' : 'h-16')}>
                <SipTimeline
                  callMessages={calls}
                  registerMessages={registers}
                  sipMessages={sip}
                  actionLogs={logs}
                  running={running}
                  emptyMessage={running ? consoleInspector.waitingTimeline : copy.noSip}
                />
              </div>
              {(traffic.total > 0 || logs.length > 0) && <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t px-4 py-2 text-xs text-muted-foreground">
                <span>{copy.scope}</span>
                {traffic.earliest != null && <span className="font-mono">{formatTime(traffic.earliest)} – {formatTime(traffic.dialogs[0].latest.timestamp)}</span>}
              </div>}
            </section>
            <div className={cn('grid grid-cols-1 gap-3', traffic.total > 0 && '@min-[46rem]/monitor:grid-cols-[1.15fr_1fr]')}>
              <NodeProgress progress={progress} running={running} />
              {traffic.total > 0 && <SignalDistribution traffic={traffic} />}
            </div>
            {traffic.total > 0 && <DialogTraffic key={runKey} traffic={traffic} />}
          </>}
        </div>
      </div>
    </div>
  );
}
