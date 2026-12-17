import type { NodeProps } from '@xyflow/react';
import { useExecutionNodeState, useExecutionStepProgress } from '@/features/execution/store/execution-store';
import { useI18n } from '@/lib/i18n/provider';
import { getCanonicalCommandName, getCommandDisplayNumber, getResponseCodeLabel } from '../../lib/command-number';
import { isTemplateMakeCall } from '../../lib/role-template';
import { useFlowEditorEdges, useFlowEditorLoadedScenarioId, useFlowEditorNodes } from '../../store/flow-editor-context';
import { getBuiltinAudio, type CommandNode as CommandNodeType } from '../../types/scenario';
import { DEFAULT_PLAY_AUDIO_TIMEOUT } from '../properties/command-properties-shared';
import { nodeMessages } from './node-messages';
import { NodeShell } from './node-shell';
import { commandTitle, duration, stepIcon } from './step-presentation';

export function CommandNode({ data, id, selected }: NodeProps<CommandNodeType>) {
  const {
    locale,
    messages: { audioSource, pendingCall, pbxConnection, poolRole, scenarioTree },
  } = useI18n();
  const { command: copy, summary, playback, panel, sip } = nodeMessages[locale];
  const scenarioId = useFlowEditorLoadedScenarioId();
  const execution = useExecutionNodeState(id, scenarioId);
  const progress = useExecutionStepProgress(id, scenarioId);
  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const command = getCanonicalCommandName(data.command);
  const Icon = stepIcon('command', command);
  const call = data.callId || panel.currentCall;
  let value: string;
  let detail = data.timeout ? `${call} · ${duration(data.timeout)}` : call;

  switch (command) {
    case 'MakeCall':
    case 'BlindTransfer':
      value = command === 'MakeCall' && isTemplateMakeCall(id, nodes, edges)
        ? poolRole.targetAtRun
        : getCommandDisplayNumber(data) || summary.missingNumber;
      break;
    case 'Answer':
      value =
        data.answerTrigger === 'immediate'
          ? copy.immediate
          : data.answerTrigger === 'notify-talk'
            ? summary.notify
            : data.answerTrigger === 'auto-answer-header'
              ? summary.autoHeader
              : summary.auto;
      detail = data.answerTrigger === 'immediate' ? call : `${call} · ${duration(data.timeout ?? 10000)}`;
      break;
    case 'Ringing':
    case 'PlayAudio': {
      const voice = getBuiltinAudio(data.builtinAudio);
      const file = typeof data.filePath === 'string' ? data.filePath.split(/[\\/]/).pop() : undefined;
      value = voice
        ? audioSource.voices[voice.id]
        : file || (command === 'Ringing' ? summary.noEarlyMedia : summary.missingAudio);
      if (command === 'PlayAudio') {
        detail =
          data.playbackMode === 'loop'
            ? `${playback.loop} · ${duration(data.timeout ?? DEFAULT_PLAY_AUDIO_TIMEOUT)}`
            : data.playbackMode === 'until_bye'
              ? playback.peer
              : playback.once;
      }
      break;
    }
    case 'Cancel':
      value = pendingCall.cancel;
      detail = `${call} · ${duration(data.timeout ?? 5000)}`;
      break;
    case 'Reject':
      value = getResponseCodeLabel(data.responseCode) ?? summary.missingResponse;
      break;
    case 'SendDTMF':
      value = data.digits || summary.missingDigits;
      detail = `${data.intervalMs ?? 100} ms · ${scenarioTree.createModal.dtmfModes[data.dtmfMode ?? 'rtp']}`;
      break;
    case 'ReferCall':
    case 'AcceptRefer':
      value =
        command === 'ReferCall'
          ? `${data.referRecipient || '—'} → ${data.number || '—'}`
          : data.number || summary.missingNumber;
      detail = `${call} · ${duration(data.timeout ?? 10000)}`;
      break;
    case 'MuteTransfer':
      value = `${data.primaryCallId || '—'} → ${data.consultCallId || '—'}`;
      detail = copy.consultTransfer;
      break;
    case 'UpdateWANIP':
      value = data.wanIp || sip.notSet;
      detail = panel.wanIp;
      break;
    case 'Release':
      value = summary.end;
      break;
    case 'Hold':
      value = summary.hold;
      break;
    case 'Retrieve':
      value = summary.resume;
      break;
    default:
      value = command;
  }

  if ((command === 'MakeCall' || command === 'Answer') && data.recordAudio)
    detail = `${pbxConnection.recordAudio} · ${detail}`;

  return (
    <NodeShell
      nodeId={id}
      data={data}
      title={data.label?.length > 14 ? command : commandTitle(data)}
      description={data.label}
      icon={<Icon className="size-4" />}
      tone="command"
      selected={selected}
      status={execution?.status}
      progress={progress}
      summary={value}
      detail={detail}
    />
  );
}
