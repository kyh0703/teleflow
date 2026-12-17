import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { DEFAULT_INLINE_EVENT_TIMEOUT_MS, MAX_REINVITE_TIMEOUT_MS } from '../../lib/event-defaults';
import { normalizeEventName } from '../../lib/event-label';
import { DEFAULT_CALL_ID, normalizeIncomingMatchMode, type EventNode, type EventNodeData } from '../../types/scenario';
import { DtmfModeSelect, normalizeDtmfDigits } from '../nodes/dtmf-mode-select';
import { nodeSelectClass } from '../nodes/node-fields';
import { nodeMessages } from '../nodes/node-messages';

interface EventPropertiesProps {
  node: EventNode;
  onUpdate: (patch: Partial<EventNodeData>) => void;
}

export function EventProperties({ node: { data }, onUpdate }: EventPropertiesProps) {
  const { locale, messages: { pendingCall, scenarioTree, pbxConnection } } = useI18n();
  const copy = nodeMessages[locale].event;
  const name = normalizeEventName(data.event);
  const match = normalizeIncomingMatchMode(data.matchMode, data.number);
  const waitForPeer = name === 'Disconnected' && data.waitForPeerHangup;
  const delayLabel = name === 'Timeout' ? copy.timeout : name === 'Incoming' ? copy.delay
    : name === 'DtmfReceived' ? copy.dtmfTimeout : pendingCall.timeout;
  const reInvite = name === 'ReInviteReceived';
  const defaultTimeout = reInvite || name === 'Timeout' || name === 'Incoming' || name === 'DtmfReceived' ? DEFAULT_INLINE_EVENT_TIMEOUT_MS : '';

  return (
    <div className="space-y-4">
      {name === 'Incoming' && <>
        <label className="grid grid-cols-1 gap-1.5 text-sm font-medium">
          {copy.callerFilter}
          <SelectField className={nodeSelectClass} aria-label={copy.matchMode} value={match}
            onValueChange={value => onUpdate({ matchMode: normalizeIncomingMatchMode(value, data.number) })}>
            <SelectOption value="any_caller">{copy.any}</SelectOption>
            <SelectOption value="caller_number">{copy.specific}</SelectOption>
          </SelectField>
        </label>
        {match === 'caller_number' && (
          <label className="grid gap-1.5 text-sm font-medium">
            {scenarioTree.createModal.fields.callerNumber}
            <Input aria-label={copy.callerNumber} value={data.number ?? ''}
              onChange={event => onUpdate({ matchMode: 'caller_number', number: event.target.value })} />
          </label>
        )}
        <label className="grid gap-1.5 text-sm font-medium">
          {copy.calledExtension}
          <Input aria-label={copy.extensionField} value={data.calledNumber ?? ''} placeholder={copy.anyExtension}
            onChange={event => onUpdate({ calledNumber: event.target.value })} />
        </label>
        {data.afterDtmfNodeId && <p className="text-xs text-muted-foreground">{copy.afterDtmf}</p>}
        {data.afterSignalNodeId && <p className="text-xs text-muted-foreground">
          {data.minSignalDelayMs ? formatMessage(copy.afterRinging, { seconds: data.minSignalDelayMs / 1000 }) : copy.afterSignal}
        </p>}
      </>}

      {name === 'DtmfReceived' && <>
        <DtmfModeSelect label={copy.transport} value={data.dtmfMode} onChange={dtmfMode => onUpdate({ dtmfMode })} />
        <label className="grid gap-1.5 text-sm font-medium">
          {copy.expectedDigit}
          <Input aria-label={copy.digitField} value={data.expectedDigit ?? ''} placeholder={copy.anyDigit}
            onChange={event => onUpdate({ expectedDigit: normalizeDtmfDigits(event.target.value, 1) })} />
        </label>
      </>}

      {name === 'Disconnected' && (waitForPeer ? (
        <p className="text-sm font-medium">{pbxConnection.untilPeer}</p>
      ) : <>
        {(data.requireCancel || data.expectedRejectCode === undefined) && (
          <label className="flex min-h-7 items-center gap-2 text-sm">
            <Checkbox checked={data.requireCancel === true} onCheckedChange={requireCancel => onUpdate({ requireCancel })} />
            {pendingCall.waitForCancel}
          </label>
        )}
        {!data.requireCancel && (
          <label className="grid gap-1.5 text-sm font-medium">
            {copy.rejection}
            <Input type="number" min={400} max={699} step={1} placeholder="BYE" value={data.expectedRejectCode ?? ''}
              onChange={event => onUpdate({ expectedRejectCode: event.target.value ? event.target.valueAsNumber : undefined })} />
          </label>
        )}
      </>)}

      {name === 'Alerted' && (
        <label className="flex min-h-7 items-center gap-2 text-sm">
          <Checkbox checked={data.requireRinging === true} onCheckedChange={requireRinging => onUpdate({ requireRinging })} />
          {pendingCall.waitForRinging}
        </label>
      )}
      {reInvite && <p className="text-xs text-muted-foreground">{copy.reInvite}</p>}
      {!waitForPeer && (
        <label className="grid gap-1.5 text-sm font-medium">
          {pendingCall.timeout}
          <Input aria-label={delayLabel} type="number" min={1} max={reInvite ? MAX_REINVITE_TIMEOUT_MS : undefined} step={1} value={data.timeout ?? defaultTimeout}
            onChange={event => {
              const timeout = Number.parseInt(event.target.value, 10);
              onUpdate({ timeout: Number.isNaN(timeout) ? undefined : Math.max(1, timeout) });
            }} />
        </label>
      )}
      {(name === 'Timeout' || waitForPeer) && (
        <label className="flex min-h-7 items-center gap-2 text-sm">
          <Checkbox checked={data.measureRtp === true} onCheckedChange={measureRtp => onUpdate({ measureRtp })} />
          {copy.measureRtp}
        </label>
      )}
      {name !== 'Timeout' && (
        <label className="grid gap-1.5 text-sm font-medium">
          {pendingCall.callId}
          <Input value={data.callId ?? ''} placeholder={DEFAULT_CALL_ID}
            onChange={event => onUpdate({ callId: event.target.value || undefined })} />
        </label>
      )}
    </div>
  );
}
