import { useId, useLayoutEffect } from 'react';
import { Activity, ArrowLeftRight, ChevronDown, CircleCheck, CircleDashed, CircleStop, CircleX, Logs } from 'lucide-react';
import { usePanelRef } from 'react-resizable-panels';
import { Button } from '@/components/ui/button';
import { ExecutionLog } from '@/features/execution/components/execution-log';
import { ExecutionTimeline } from '@/features/execution/components/execution-timeline';
import { SipFlowSheet } from '@/features/execution/components/sip-flow-sheet';
import { redactSip } from '@/features/execution/lib/redact-sip';
import {
  useExecutionActionLogs,
  useExecutionLastRunResult,
  useExecutionScenarioError,
  useExecutionStatus,
  useExecutionStore,
} from '@/features/execution/store/execution-store';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';
import {
  useWorkspaceConsolePanelSize,
  useWorkspaceSipFlow,
  useWorkspacePanelActions,
} from './store/workspace-panel-store';

function RunStatus() {
  const { messages: { consoleInspector: copy } } = useI18n();
  const status = useExecutionStatus();
  const last = useExecutionLastRunResult();
  const error = useExecutionScenarioError();
  const outcome = status === 'idle' && last ? last.outcome : status;
  const Icon = { idle: CircleDashed, running: Activity, failed: CircleX, completed: CircleCheck, stopped: CircleStop }[outcome];
  let label: string = copy.status[status];
  if (status === 'idle' && last) {
    label = last.outcome === 'completed' ? copy.status.lastCompleted : copy.status.lastFailed;
    if (last.failedNodeId) label = formatMessage(copy.failedAt, { node: last.failedNodeId });
  }
  const reason = outcome === 'failed' && (error || last?.failureReason);
  const summary = redactSip(reason ? `${label}: ${reason}` : label);
  return (
    <span role="status" title={summary} className={cn(
      'ml-auto flex min-w-4 items-center gap-1.5 text-xs font-medium text-muted-foreground',
      outcome === 'running' && 'text-[var(--accent-text)]',
      outcome === 'failed' && 'text-destructive',
      outcome === 'completed' && 'text-[var(--flow-success-text)]',
    )}>
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="truncate @max-[24rem]/console:sr-only">{summary}</span>
    </span>
  );
}

function ConsoleInspector() {
  const { messages: { consoleInspector: copy, monitor } } = useI18n();
  const id = useId();
  const { setConsoleOpen, showExecutionTimeline } = useWorkspacePanelActions();
  const logs = useExecutionActionLogs();
  const sipCount = useExecutionStore((state) => state.callMessages.length + state.registerMessages.length || state.sipMessages.length);
  let errors = 0;
  for (const log of logs) if (log.level === 'error') errors++;

  return (
    <div className="@container/console flex h-full min-h-0 min-w-0 flex-col border-t border-border bg-card">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-background px-1 @min-[26rem]/console:px-2">
        <h2 aria-label={copy.logs} aria-describedby={`${id}-logs`} className="flex min-w-0 items-center gap-1.5 text-xs font-semibold">
          <Logs aria-hidden="true" className="size-4 shrink-0" />
          <span className="truncate @max-[24rem]/console:sr-only">{copy.logs}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{logs.length}</span>
          {errors > 0 && <span className="flex items-center gap-1 text-destructive"><CircleX aria-hidden="true" className="size-3.5" />{errors}</span>}
        </h2>
        <span hidden id={`${id}-logs`}>{formatMessage(copy.entries, { count: logs.length })}{errors ? ` · ${formatMessage(copy.errors, { count: errors })}` : ''}</span>
        <Button variant="ghost" size="custom" type="button" aria-label={monitor.ladder} aria-haspopup="dialog" aria-describedby={`${id}-sip`} onClick={() => showExecutionTimeline()}
          className="flex shrink-0 items-center gap-1.5 rounded-md bg-accent px-2 py-1 text-xs font-medium text-[var(--accent-text)] hover:bg-primary/15 focus-visible:outline-2 focus-visible:outline-ring">
          <ArrowLeftRight aria-hidden="true" className="size-3.5" />{monitor.ladder}<span className="font-mono">{sipCount}</span>
        </Button>
        <span hidden id={`${id}-sip`}>{formatMessage(copy.sipMessages, { count: sipCount })}</span>
        <RunStatus />
        <Button variant="ghost" size="custom" type="button" aria-label={copy.collapse} title={copy.collapse} onClick={() => setConsoleOpen(false)}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          <ChevronDown className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <ExecutionLog onOpenTimeline={showExecutionTimeline} />
      </div>
    </div>
  );
}

export function FlowConsolePanel({ children, open = true }: { children: React.ReactNode; open?: boolean }) {
  const consolePanelSize = useWorkspaceConsolePanelSize();
  const effectiveConsolePanelSize = Math.max(consolePanelSize, 33);
  const { setConsolePanelSize, closeSipFlow } = useWorkspacePanelActions();
  const sipFlow = useWorkspaceSipFlow();
  const consoleRef = usePanelRef();
  const initialConsoleSize = open ? effectiveConsolePanelSize : 0;

  useLayoutEffect(() => {
    const panel = consoleRef.current;
    if (!panel) return;
    if (!open) panel.resize('0%');
    else if (panel.getSize().asPercentage <= 0) panel.resize(`${effectiveConsolePanelSize}%`);
  }, [consoleRef, effectiveConsolePanelSize, open]);

  return (
    <>
    <ResizablePanelGroup
      orientation="vertical"
      className="h-full min-h-0"
      defaultLayout={{
        'flow-content': 100 - initialConsoleSize,
        console: initialConsoleSize,
      }}
      onLayoutChanged={(layout) => {
        const consoleSize = layout.console;
        if (open && typeof consoleSize === 'number' && consoleSize > 0) {
          setConsolePanelSize(consoleSize);
        }
      }}
    >
      <ResizablePanel id="flow-content" minSize="10%">
        <div className="h-full min-h-0">{children}</div>
      </ResizablePanel>
      <ResizableHandle withHandle disabled={!open} className={open ? undefined : 'hidden'} />
      <ResizablePanel id="console" panelRef={consoleRef} minSize={open ? '20%' : '0%'} maxSize="50%">
        {open && <ConsoleInspector />}
      </ResizablePanel>
    </ResizablePanelGroup>
    {sipFlow && <SipFlowSheet onClose={closeSipFlow} status={<RunStatus />}>
      <ExecutionTimeline initialSelection={sipFlow.callId} />
    </SipFlowSheet>}
    </>
  );
}
