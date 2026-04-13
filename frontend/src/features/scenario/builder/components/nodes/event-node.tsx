import type { NodeProps } from '@xyflow/react';
import {
  Bell,
  PhoneMissed,
  BellRing,
  PhoneCall,
  Clock,
  Pause,
  Play,
  ArrowRightLeft,
  Ear,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { normalizeIncomingMatchMode, type EventNode as EventNodeType } from '../../types/scenario';
import { useFlowEditorActions, useFlowEditorValidationErrors } from '../../store/flow-editor-context';
import { useExecutionNodeState } from '@/features/execution/store/execution-store';
import { usesInlineEventEditor } from '../../lib/command-number';
import { formatEventLabel, normalizeEventName } from '../../lib/event-label';
import { DEFAULT_INLINE_EVENT_TIMEOUT_MS } from '../../lib/event-defaults';
import { NodeShell } from './node-shell';

const EVENT_ICONS = {
  Incoming: Bell,
  Disconnected: PhoneMissed,
  Alerted: BellRing,
  Connected: PhoneCall,
  Timeout: Clock,
  Held: Pause,
  Retrieved: Play,
  Transferred: ArrowRightLeft,
  DtmfReceived: Ear,
} as const;

function getExecutionState(status?: string): 'running' | 'completed' | 'failed' | null {
  switch (status) {
    case 'running':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    default:
      return null;
  }
}

function getEventSummary(data: EventNodeType['data']): string | null {
  const eventName = normalizeEventName(data.event);

  switch (eventName) {
    case 'Timeout':
      return data.timeout ? `Wait ${data.timeout}ms` : 'Waiting for timeout';
    case 'DtmfReceived':
      return data.expectedDigit ? `Expect ${data.expectedDigit}` : 'Expect any digit';
    case 'Incoming':
      return normalizeIncomingMatchMode(data.matchMode, data.number) === 'caller_number' && data.number
        ? `Wait for caller ${data.number}`
        : 'Wait for any caller';
    default:
      return null;
  }
}

function normalizeTimeoutValue(value: string): number | undefined {
  const nextTimeout = Number.parseInt(value, 10);
  return Number.isNaN(nextTimeout) ? undefined : Math.max(1, nextTimeout);
}

export function EventNode({ data, id, selected }: NodeProps<EventNodeType>) {
  const eventName = normalizeEventName(data.event);
  const Icon = EVENT_ICONS[eventName as keyof typeof EVENT_ICONS] ?? Bell;
  const { updateNodeData } = useFlowEditorActions();
  const validationErrors = useFlowEditorValidationErrors();
  const hasError = validationErrors.some((error) => error.nodeId === id);
  const nodeExecState = useExecutionNodeState(id);
  const usesInlineEditor = usesInlineEventEditor(eventName);
  const timeoutValue = data.timeout ?? DEFAULT_INLINE_EVENT_TIMEOUT_MS;
  const incomingMatchMode = normalizeIncomingMatchMode(data.matchMode, data.number);
  const details = [data.callId ? { label: 'Call ID', value: data.callId } : null].filter(Boolean) as Array<{
    label: string;
    value: string;
  }>;
  const detailRows = details.length > 0 ? (
    <div className="space-y-2">
      {details.map((detail) => (
        <div key={detail.label} className="flex items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground">{detail.label}</span>
          <span className="max-w-[132px] truncate font-medium text-card-foreground" title={detail.value}>
            {detail.value}
          </span>
        </div>
      ))}
    </div>
  ) : null;
  const inlineEditor =
    eventName === 'Timeout' ? (
      <div className="space-y-2">
        <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">Timeout (ms)</div>
        <Input
          aria-label="Timeout delay"
          type="number"
          min={1}
          value={timeoutValue}
          onChange={(event) => {
            updateNodeData(id, {
              timeout: normalizeTimeoutValue(event.target.value),
            });
          }}
          className="nodrag nopan border-slate-200 bg-background text-sm shadow-none"
        />
      </div>
    ) : eventName === 'Incoming' ? (
      <div className="space-y-3">
        <div className="space-y-2">
          <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">Caller Filter</div>
          <select
            aria-label="Incoming match mode"
            value={incomingMatchMode}
            onChange={(event) => {
              updateNodeData(id, {
                matchMode: event.target.value,
              });
            }}
            className="nodrag nopan flex h-9 w-full rounded-md border border-slate-200 bg-background px-3 text-sm shadow-none outline-none"
          >
            <option value="any_caller">Any caller</option>
            <option value="caller_number">Specific caller number</option>
          </select>
        </div>
        {incomingMatchMode === 'caller_number' ? (
          <div className="space-y-2">
            <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">Caller Number</div>
            <Input
              aria-label="Incoming caller number"
              value={data.number ?? ''}
              onChange={(event) => {
                updateNodeData(id, {
                  matchMode: 'caller_number',
                  number: event.target.value,
                });
              }}
              className="nodrag nopan border-slate-200 bg-background text-sm shadow-none"
            />
          </div>
        ) : null}
        <div className="space-y-2">
          <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">Timeout (ms)</div>
          <Input
            aria-label="Incoming delay"
            type="number"
            min={1}
            value={timeoutValue}
            onChange={(event) => {
              updateNodeData(id, {
                timeout: normalizeTimeoutValue(event.target.value),
              });
            }}
            className="nodrag nopan border-slate-200 bg-background text-sm shadow-none"
          />
        </div>
      </div>
    ) : null;
  const body =
    usesInlineEditor ? (
      <div className="space-y-3">
        {inlineEditor}
        {detailRows}
      </div>
    ) : (
      detailRows
    );

  return (
    <NodeShell
      nodeId={id}
      title={formatEventLabel(data.event)}
      icon={<Icon className="h-4 w-4" />}
      tone="event"
      selected={selected}
      status={nodeExecState?.status ? getExecutionState(nodeExecState.status) : hasError ? 'error' : null}
      summary={usesInlineEditor ? null : getEventSummary(data)}
    >
      {body}
    </NodeShell>
  );
}
