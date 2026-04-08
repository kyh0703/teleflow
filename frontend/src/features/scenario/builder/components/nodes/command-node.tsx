import type { NodeProps } from '@xyflow/react';
import { Phone, PhoneIncoming, BellRing, PhoneOff, Volume2, Hash, Pause, Play, ArrowRightLeft } from 'lucide-react';
import { Input } from '@/components/ui/input';
import type { CommandNode as CommandNodeType } from '../../types/scenario';
import { useFlowEditorActions, useFlowEditorValidationErrors } from '../../store/flow-editor-context';
import {
  getCommandDisplayNumber,
  normalizeCommandNumberUpdate,
  usesInlineCommandEditor,
} from '../../lib/command-number';
import { useExecutionNodeState } from '@/features/execution/store/execution-store';
import { NodeShell } from './node-shell';

const COMMAND_ICONS = {
  MakeCall: Phone,
  Answer: PhoneIncoming,
  Respond: BellRing,
  Release: PhoneOff,
  PlayAudio: Volume2,
  SendDTMF: Hash,
  Hold: Pause,
  Retrieve: Play,
  BlindTransfer: ArrowRightLeft,
  MuteTransfer: ArrowRightLeft,
} as const;

function getPlayAudioPlaybackModeLabel(playbackMode?: CommandNodeType['data']['playbackMode']): string {
  return playbackMode === 'loop' ? 'Loop' : 'User input timeout';
}

function normalizeDtmfDigits(value: string): string {
  return value.replace(/[^0-9*#A-Da-d]/g, '').toUpperCase();
}

function normalizeDtmfInterval(value: string): number {
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    return 100;
  }

  return Math.max(50, Math.min(1000, parsed));
}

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

function getCommandSummary(data: CommandNodeType['data']): string | null {
  switch (data.command) {
    case 'MakeCall':
      return getCommandDisplayNumber(data);
    case 'PlayAudio':
      return data.filePath?.split(/[\\/]/).pop() ?? null;
    case 'Respond':
      return data.responseCode ? `${data.responseCode}` : null;
    case 'SendDTMF':
      return data.digits ? `Digits ${data.digits}` : null;
    case 'BlindTransfer':
      return getCommandDisplayNumber(data);
    case 'MuteTransfer':
      return 'Consult transfer';
    default:
      return null;
  }
}

export function CommandNode({ data, id, selected }: NodeProps<CommandNodeType>) {
  const Icon = COMMAND_ICONS[data.command as keyof typeof COMMAND_ICONS] ?? Phone;
  const { updateNodeData } = useFlowEditorActions();
  const validationErrors = useFlowEditorValidationErrors();
  const hasError = validationErrors.some((error) => error.nodeId === id);
  const nodeExecState = useExecutionNodeState(id);
  const displayNumber = getCommandDisplayNumber(data) ?? '';
  const playAudioPlaybackModeLabel = getPlayAudioPlaybackModeLabel(data.playbackMode);
  const usesInlineEditor = usesInlineCommandEditor(data.command);
  const details = [
    data.callId ? { label: 'Call ID', value: data.callId } : null,
    data.command === 'Respond' && data.responseCode ? { label: 'Code', value: `${data.responseCode}` } : null,
    data.command === 'PlayAudio' ? { label: 'Mode', value: playAudioPlaybackModeLabel } : null,
    data.timeout
      ? {
          label: data.command === 'PlayAudio' ? (data.playbackMode === 'loop' ? 'Loop For' : 'Input Timeout') : 'Timeout',
          value: `${data.timeout}ms`,
        }
      : null,
    data.primaryCallId ? { label: 'Primary', value: data.primaryCallId } : null,
    data.consultCallId ? { label: 'Consult', value: data.consultCallId } : null,
  ].filter(Boolean) as Array<{ label: string; value: string }>;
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
    data.command === 'MakeCall' || data.command === 'BlindTransfer' ? (
      <div className="space-y-2">
        <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">Number</div>
        <Input
          aria-label={`${data.command} number`}
          value={displayNumber}
          onChange={(event) => updateNodeData(id, normalizeCommandNumberUpdate(event.target.value))}
          className="nodrag nopan border-slate-200 bg-background text-sm shadow-none"
        />
      </div>
    ) : data.command === 'SendDTMF' ? (
      <>
        <div className="space-y-2">
          <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">Digits</div>
          <Input
            aria-label="SendDTMF digits"
            value={data.digits ?? ''}
            onChange={(event) => updateNodeData(id, { digits: normalizeDtmfDigits(event.target.value) })}
            placeholder="1234*#"
            maxLength={20}
            className="nodrag nopan border-slate-200 bg-background text-sm shadow-none"
          />
          <p className="text-xs text-muted-foreground">Valid: 0-9, *, #, A-D (max 20 digits)</p>
        </div>
        <div className="space-y-2">
          <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">Interval</div>
          <Input
            aria-label="SendDTMF interval"
            type="number"
            value={data.intervalMs ?? 100}
            onChange={(event) => updateNodeData(id, { intervalMs: normalizeDtmfInterval(event.target.value) })}
            min={50}
            max={1000}
            step={10}
            className="nodrag nopan border-slate-200 bg-background text-sm shadow-none"
          />
          <p className="text-xs text-muted-foreground">Delay between each digit (min: 50ms, default: 100ms)</p>
        </div>
      </>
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
      title={data.label}
      icon={<Icon className="h-4 w-4" />}
      tone="command"
      selected={selected}
      status={nodeExecState?.status ? getExecutionState(nodeExecState.status) : hasError ? 'error' : null}
      summary={usesInlineEditor ? null : getCommandSummary(data)}
    >
      {body}
    </NodeShell>
  );
}
