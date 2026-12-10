import { useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { Phone, PhoneIncoming, BellRing, PhoneOff, Volume2, Hash, Pause, Play, ArrowRightLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import type { CommandNode as CommandNodeType } from '../../types/scenario';
import { useFlowEditorActions, useFlowEditorValidationErrors } from '../../store/flow-editor-context';
import {
  getCanonicalCommandName,
  getCommandDisplayNumber,
  getResponseCodeLabel,
  getResponseCodeSuggestions,
  isRejectCommand,
  normalizeCommandNumberUpdate,
  parseResponseCodeInput,
  usesInlineCommandEditor,
} from '../../lib/command-number';
import { useExecutionNodeState } from '@/features/execution/store/execution-store';
import { NodeShell } from './node-shell';
import { DtmfModeSelect, normalizeDtmfDigits } from './dtmf-mode-select';
import { NumberCombobox } from '../properties/number-combobox';
import { SelectWAVFile } from '../../../../../../bindings/teleflow/internal/adapters/wails/binding/mediabinding';

const COMMAND_ICONS = {
  MakeCall: Phone,
  Answer: PhoneIncoming,
  Ringing: BellRing,
  Reject: BellRing,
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
  if (isRejectCommand(data.command)) {
    return getResponseCodeLabel(data.responseCode);
  }

  switch (data.command) {
    case 'MakeCall':
      return getCommandDisplayNumber(data);
    case 'Ringing':
      return null;
    case 'PlayAudio':
      return data.filePath?.split(/[\\/]/).pop() ?? null;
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
  const canonicalCommand = getCanonicalCommandName(data.command);
  const isReject = isRejectCommand(data.command);
  const displayNumber = getCommandDisplayNumber(data) ?? '';
  const [responseCodeInput, setResponseCodeInput] = useState(() => getResponseCodeLabel(data.responseCode) ?? '');
  const playAudioPlaybackModeLabel = getPlayAudioPlaybackModeLabel(data.playbackMode);
  const usesInlineEditor = usesInlineCommandEditor(data.command);
  const showsInlineBodyEditor = usesInlineEditor || data.command === 'Ringing';
  const responseCodeSuggestions = getResponseCodeSuggestions();
  const parsedResponseCodeInput = parseResponseCodeInput(responseCodeInput);
  const selectedResponseCodeSuggestion =
    parsedResponseCodeInput !== undefined ? getResponseCodeLabel(parsedResponseCodeInput) : null;
  const [isSelectingAudioFile, setIsSelectingAudioFile] = useState(false);

  const handleResponseCodeChange = (nextValue: string) => {
    setResponseCodeInput(nextValue);
    updateNodeData(id, { responseCode: parseResponseCodeInput(nextValue) });
  };

  const handleResponseCodeInputChange = (nextValue: string) => {
    setResponseCodeInput(nextValue);

    const nextResponseCode = parseResponseCodeInput(nextValue);
    if (nextValue.trim() === '' || nextResponseCode !== undefined) {
      updateNodeData(id, { responseCode: nextResponseCode });
    }
  };

  const handleSelectRingingFile = async () => {
    setIsSelectingAudioFile(true);
    try {
      const filePath = await SelectWAVFile();
      if (!filePath) {
        return;
      }

      updateNodeData(id, { filePath });
      toast.success('Early media file selected');
    } catch (err: any) {
      toast.error(`Invalid audio file: ${err?.message || err}`);
    } finally {
      setIsSelectingAudioFile(false);
    }
  };

  const details = [
    data.callId ? { label: 'Call ID', value: data.callId } : null,
    data.command === 'PlayAudio' ? { label: 'Mode', value: playAudioPlaybackModeLabel } : null,
    data.timeout && data.command !== 'Answer'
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
        <div className="text-[11px] font-medium uppercase text-muted-foreground">Number</div>
        <Input
          aria-label={`${data.command} number`}
          value={displayNumber}
          onChange={(event) => updateNodeData(id, normalizeCommandNumberUpdate(event.target.value))}
          className="nodrag nopan border-border bg-card text-sm shadow-none dark:bg-[#2a2a2d]"
        />
      </div>
    ) : data.command === 'Answer' ? (
      <div className="space-y-2">
        <label className="grid gap-2">
          <span className="text-[11px] font-medium uppercase text-muted-foreground">Answer when</span>
          <select
            aria-label="Answer when"
            value={data.answerTrigger ?? ''}
            onChange={(event) => updateNodeData(id, { answerTrigger: event.target.value as CommandNodeType['data']['answerTrigger'] })}
            className="nodrag nopan h-9 w-full rounded-md border border-border bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring dark:bg-[#2a2a2d]"
          >
            <option value="">Auto: NOTIFY Event: talk, INVITE auto-answer delay, otherwise immediately</option>
            <option value="immediate">Immediately</option>
            <option value="notify-talk">On NOTIFY Event: talk (3PCC remote answer)</option>
            <option value="auto-answer-header">When INVITE requests auto-answer</option>
          </select>
        </label>
        {data.answerTrigger !== 'immediate' ? (
          <label className="grid gap-2">
            <span className="text-[11px] font-medium uppercase text-muted-foreground">Timeout (ms)</span>
            <Input
              aria-label="Answer timeout (ms)"
              type="number"
              min={1}
              step={1}
              value={data.timeout ?? 10000}
              onChange={(event) => {
                const timeout = Number(event.target.value);
                if (Number.isInteger(timeout) && timeout > 0) updateNodeData(id, { timeout });
              }}
              className="nodrag nopan border-border bg-card text-sm shadow-none dark:bg-[#2a2a2d]"
            />
          </label>
        ) : null}
      </div>
    ) : isReject ? (
      <NumberCombobox
        id={`${id}-responseCode`}
        label="Response Code"
        ariaLabel="Response Code"
        value={selectedResponseCodeSuggestion}
        inputValue={responseCodeInput}
        suggestions={responseCodeSuggestions}
        onChange={handleResponseCodeChange}
        onInputChange={handleResponseCodeInputChange}
        placeholder="486 or 603"
        description="Allowed: failure responses 400-699."
        emptyMessage="No response codes found."
        inputClassName="w-full nodrag nopan border-border bg-card text-sm shadow-none dark:bg-[#2a2a2d]"
        showTrigger={false}
      />
    ) : data.command === 'SendDTMF' ? (
      <>
        <DtmfModeSelect label="SendDTMF transport" value={data.dtmfMode} onChange={(dtmfMode) => updateNodeData(id, { dtmfMode })} />
        <div className="space-y-2">
          <div className="text-[11px] font-medium uppercase text-muted-foreground">Digits</div>
          <Input
            aria-label="SendDTMF digits"
            value={data.digits ?? ''}
            onChange={(event) => updateNodeData(id, { digits: normalizeDtmfDigits(event.target.value) })}
            placeholder="1234*#"
            className="nodrag nopan border-border bg-card text-sm shadow-none dark:bg-[#2a2a2d]"
          />
          <p className="text-xs text-muted-foreground">Valid: 0-9, *, #, A-D or {'{{column}}'} (max 20 digits or placeholders)</p>
        </div>
        <div className="space-y-2">
          <div className="text-[11px] font-medium uppercase text-muted-foreground">Interval</div>
          <Input
            aria-label="SendDTMF interval"
            type="number"
            value={data.intervalMs ?? 100}
            onChange={(event) => updateNodeData(id, { intervalMs: normalizeDtmfInterval(event.target.value) })}
            min={50}
            max={1000}
            step={10}
            className="nodrag nopan border-border bg-card text-sm shadow-none dark:bg-[#2a2a2d]"
          />
          <p className="text-xs text-muted-foreground">Delay between each digit (min: 50ms, default: 100ms)</p>
        </div>
      </>
    ) : data.command === 'Ringing' ? (
      <div className="space-y-2">
        <div className="text-[11px] font-medium uppercase text-muted-foreground">Early Media</div>
        {data.filePath ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" title={data.filePath} className="max-w-[160px] truncate">
              {data.filePath.split(/[\\/]/).pop()}
            </Badge>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="nodrag nopan h-8 px-2"
              onClick={() => {
                void handleSelectRingingFile();
              }}
              disabled={isSelectingAudioFile}
            >
              Change
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="nodrag nopan h-8 px-2"
              onClick={() => updateNodeData(id, { filePath: undefined })}
            >
              Clear
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            size="sm"
            className="nodrag nopan h-8"
            onClick={() => {
              void handleSelectRingingFile();
            }}
            disabled={isSelectingAudioFile}
          >
            {isSelectingAudioFile ? 'Selecting...' : 'Select File'}
          </Button>
        )}
        <p className="text-xs text-muted-foreground">Optional WAV or raw PCM file for early media.</p>
      </div>
    ) : null;

  const body =
    showsInlineBodyEditor ? (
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
      title={isReject ? canonicalCommand : data.label}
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
