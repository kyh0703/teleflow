import type { NodeProps } from '@xyflow/react';
import { useExecutionNodeState, useExecutionStepProgress } from '@/features/execution/store/execution-store';
import { useI18n } from '@/lib/i18n/provider';
import { getResponseCodeLabel } from '../../lib/command-number';
import { DEFAULT_INLINE_EVENT_TIMEOUT_MS } from '../../lib/event-defaults';
import { formatEventLabel } from '../../lib/event-label';
import { useFlowEditorLoadedScenarioId } from '../../store/flow-editor-context';
import { normalizeIncomingMatchMode, type EventNode as EventNodeType } from '../../types/scenario';
import { nodeMessages } from './node-messages';
import { NodeShell } from './node-shell';
import { duration, stepIcon } from './step-presentation';

export function EventNode({ data, id, selected }: NodeProps<EventNodeType>) {
  const { locale, messages: { pendingCall, scenarioTree } } = useI18n();
  const { summary, event: copy, panel, sip } = nodeMessages[locale];
  const scenarioId = useFlowEditorLoadedScenarioId();
  const execution = useExecutionNodeState(id, scenarioId);
  const progress = useExecutionStepProgress(id, scenarioId);
  const name = formatEventLabel(data.event);
  const Icon = stepIcon('event', name);
  const call = data.callId || panel.currentCall;
  const timeout = data.timeout ?? DEFAULT_INLINE_EVENT_TIMEOUT_MS;
  let value: string;
  let detail = data.timeout ? `${call} · ${duration(data.timeout)}` : call;

  switch (name) {
    case 'Timeout':
      value = `${summary.delay} · ${duration(timeout)}`;
      detail = data.measureRtp ? copy.measureRtp : call;
      break;
    case 'Incoming': {
      const specific = normalizeIncomingMatchMode(data.matchMode, data.number) === 'caller_number';
      const caller = specific ? data.number || sip.notSet : summary.anyCaller;
      value = data.calledNumber ? `${caller} → ${data.calledNumber}` : caller;
      detail = `${call} · ${duration(timeout)}`;
      break;
    }
    case 'Disconnected':
      value = data.waitForPeerHangup ? summary.peer : data.requireCancel ? pendingCall.waitForCancel
        : getResponseCodeLabel(data.expectedRejectCode) ?? 'BYE';
      if (data.waitForPeerHangup) detail = data.measureRtp ? copy.measureRtp : call;
      break;
    case 'DtmfReceived':
      value = data.expectedDigit || copy.anyDigit;
      detail = `${duration(timeout)} · ${scenarioTree.createModal.dtmfModes[data.dtmfMode ?? 'rtp']}`;
      break;
    case 'Alerted': value = data.requireRinging ? pendingCall.waitForRinging : summary.provisional; break;
    case 'Connected': value = summary.connected; break;
    case 'ReInviteReceived':
      value = summary.reInvite;
      detail = `${call} · ${duration(timeout)}`;
      break;
    case 'Held': value = summary.held; break;
    case 'Retrieved': value = summary.retrieved; break;
    case 'Transferred': value = summary.transferred; break;
    default: value = name;
  }

  return (
    <NodeShell
      nodeId={id} data={data} title={name} icon={<Icon className="size-4" />} tone="event"
      selected={selected} status={execution?.status} progress={progress} summary={value} detail={detail}
    />
  );
}
