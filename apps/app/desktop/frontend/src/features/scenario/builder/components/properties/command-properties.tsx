import { useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import {
  getCanonicalCommandName, getCommandDisplayNumber, getResponseCodeLabel, getResponseCodeSuggestions,
  normalizeCommandNumberUpdate, parseResponseCodeInput,
} from '../../lib/command-number';
import { isTemplateMakeCall } from '../../lib/role-template';
import { useFlowEditorEdges, useFlowEditorNodes } from '../../store/flow-editor-context';
import { DEFAULT_CALL_ID, MAX_CANCEL_TIMEOUT_MS, type CommandNodeData } from '../../types/scenario';
import { DtmfModeSelect, normalizeDtmfDigits } from '../nodes/dtmf-mode-select';
import { nodeSelectClass } from '../nodes/node-fields';
import { nodeMessages } from '../nodes/node-messages';
import { SipHeaderEditor } from '../nodes/sip-header-editor';
import { AudioSourcePicker } from './audio-source-picker';
import { CommandAssignmentProperties } from './command-assignment-properties';
import type { CommandPropertySectionProps } from './command-properties-shared';
import { MuteTransferProperties } from './mute-transfer-properties';
import { NumberCombobox } from './number-combobox';
import { PlayAudioProperties } from './play-audio-properties';
import { UpdateWanIpProperties } from './update-wan-ip-properties';

function ResponseCode({ node: { id, data }, onUpdate }: CommandPropertySectionProps) {
  const { locale } = useI18n();
  const copy = nodeMessages[locale].command;
  const [draft, setDraft] = useState<string | null>(null);
  const input = draft ?? getResponseCodeLabel(data.responseCode) ?? '';

  function change(value: string) {
    const responseCode = parseResponseCodeInput(value);
    if (value.trim() && responseCode === undefined) {
      setDraft(value);
      return;
    }
    setDraft(null);
    if (responseCode !== data.responseCode) onUpdate({ responseCode });
  }

  return (
    <NumberCombobox
      id={`${id}-responseCode`} label={copy.responseCode} value={getResponseCodeLabel(parseResponseCodeInput(input))}
      inputValue={input} suggestions={getResponseCodeSuggestions()} placeholder={copy.responseExample}
      description={copy.responseHint} emptyMessage={copy.noCodes} showTrigger={false}
      onChange={change} onInputChange={change}
    />
  );
}

function CommandFields({ node, onUpdate }: CommandPropertySectionProps) {
  const { id, data } = node;
  const { locale, messages: { pendingCall, poolRole } } = useI18n();
  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const copy = nodeMessages[locale].command;
  const name = getCanonicalCommandName(data.command);

  if (name === 'MakeCall' && isTemplateMakeCall(id, nodes, edges)) {
    return <>
      <p className="text-sm text-muted-foreground">{poolRole.targetAtRun}</p>
      <label className="grid gap-1.5 text-sm font-medium">
        {pendingCall.timeout}
        <Input type="number" min={1} step={1} value={data.timeout ?? ''}
          onChange={event => {
            const timeout = event.target.valueAsNumber;
            if (!event.target.value) onUpdate({ timeout: undefined });
            else if (Number.isInteger(timeout) && timeout > 0) onUpdate({ timeout });
          }} />
      </label>
    </>;
  }

  switch (name) {
    case 'MakeCall':
    case 'BlindTransfer':
      return (
        <label className="grid gap-1.5 text-sm font-medium">
          {copy.number}
          <Input aria-label={`${name} ${copy.numberField}`} value={getCommandDisplayNumber(data) ?? ''}
            onChange={event => onUpdate(normalizeCommandNumberUpdate(event.target.value))} />
        </label>
      );
    case 'Cancel':
      return <>
        <p className="text-sm text-muted-foreground">{pendingCall.cancel}</p>
        <label className="grid gap-1.5 text-sm font-medium">
          {pendingCall.callId}
          <Input aria-label={`Cancel ${pendingCall.callId}`} placeholder={DEFAULT_CALL_ID} value={data.callId ?? ''}
            onChange={event => onUpdate({ callId: event.target.value || undefined })} />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          {pendingCall.timeout}
          <Input aria-label={`Cancel ${pendingCall.timeout}`} type="number" min={1} max={MAX_CANCEL_TIMEOUT_MS}
            step={1} value={data.timeout ?? 5000}
            onChange={event => onUpdate({ timeout: event.target.value ? event.target.valueAsNumber : undefined })} />
        </label>
      </>;
    case 'ReferCall':
    case 'AcceptRefer':
      return <>
        {name === 'ReferCall' && (
          <label className="grid gap-1.5 text-sm font-medium">
            {copy.referRecipient}
            <Input value={data.referRecipient ?? ''} onChange={event => onUpdate({ referRecipient: event.target.value })} />
          </label>
        )}
        <label className="grid gap-1.5 text-sm font-medium">
          {name === 'AcceptRefer' ? copy.allowedDestination : copy.dialDestination}
          <Input value={data.number ?? ''} onChange={event => onUpdate({ number: event.target.value })} />
        </label>
        {name === 'AcceptRefer' && (
          <label className="grid gap-1.5 text-sm font-medium">
            {copy.newCallId}
            <Input value={data.callId ?? ''} placeholder={DEFAULT_CALL_ID} onChange={event => onUpdate({ callId: event.target.value })} />
          </label>
        )}
        <label className="grid gap-1.5 text-sm font-medium">
          {copy.referTimeout}
          <Input type="number" min={1} step={1} value={data.timeout ?? 10000}
            onChange={event => onUpdate({ timeout: event.target.value ? event.target.valueAsNumber : undefined })} />
        </label>
      </>;
    case 'Answer': {
      const trigger = data.answerTrigger || '';
      return <>
        <div className="space-y-1.5">
          <label className="grid grid-cols-1 gap-1.5 text-sm font-medium">
            {copy.answerWhen}
            <SelectField className={nodeSelectClass} aria-label={copy.answerWhen} aria-describedby={!trigger ? `${id}-auto` : undefined}
              value={trigger} onValueChange={value => onUpdate({ answerTrigger: value as CommandNodeData['answerTrigger'] })}>
              <SelectOption value="">{nodeMessages[locale].summary.auto}</SelectOption>
              <SelectOption value="immediate">{copy.immediate}</SelectOption>
              <SelectOption value="notify-talk">{copy.notify}</SelectOption>
              <SelectOption value="auto-answer-header">{copy.autoAnswer}</SelectOption>
            </SelectField>
          </label>
          {!trigger && <p id={`${id}-auto`} className="text-xs leading-5 text-muted-foreground">{copy.auto}</p>}
        </div>
        {trigger !== 'immediate' && (
          <label className="grid gap-1.5 text-sm font-medium">
            {pendingCall.timeout}
            <Input aria-label={copy.answerTimeout} type="number" min={1} step={1} value={data.timeout ?? 10000}
              onChange={event => {
                const timeout = event.target.valueAsNumber;
                if (Number.isInteger(timeout) && timeout > 0) onUpdate({ timeout });
              }} />
          </label>
        )}
      </>;
    }
    case 'Reject': return <ResponseCode node={node} onUpdate={onUpdate} />;
    case 'SendDTMF':
      return <>
        <DtmfModeSelect label={copy.transport} value={data.dtmfMode} onChange={dtmfMode => onUpdate({ dtmfMode })} />
        <div className="space-y-1.5">
          <label className="grid gap-1.5 text-sm font-medium">
            {copy.digits}
            <Input aria-label={copy.digitsField} aria-describedby={`${id}-digits-hint`} value={data.digits ?? ''}
              onChange={event => onUpdate({ digits: normalizeDtmfDigits(event.target.value) })} />
          </label>
          <p id={`${id}-digits-hint`} className="text-xs leading-5 text-muted-foreground">{copy.digitsHint}</p>
        </div>
        <div className="space-y-1.5">
          <label className="grid gap-1.5 text-sm font-medium">
            {copy.interval}
            <Input aria-label={copy.intervalField} aria-describedby={`${id}-interval-hint`} type="number" min={50}
              max={1000} step={10} value={data.intervalMs ?? 100}
              onChange={event => {
                const interval = Number.parseInt(event.target.value, 10);
                onUpdate({ intervalMs: Number.isNaN(interval) ? 100 : Math.max(50, Math.min(1000, interval)) });
              }} />
          </label>
          <p id={`${id}-interval-hint`} className="text-xs leading-5 text-muted-foreground">{copy.intervalHint}</p>
        </div>
      </>;
    case 'Ringing': return <AudioSourcePicker data={data} onUpdate={onUpdate} />;
    case 'PlayAudio': return <PlayAudioProperties node={node} onUpdate={onUpdate} />;
    case 'MuteTransfer':
      return <>
        <CommandAssignmentProperties node={node} />
        <MuteTransferProperties node={node} onUpdate={onUpdate} />
      </>;
    case 'UpdateWANIP':
      return (
        <CommandAssignmentProperties node={node}>
          {instance => <UpdateWanIpProperties node={node} onUpdate={onUpdate} instance={instance} />}
        </CommandAssignmentProperties>
      );
    default: return null;
  }
}

export function CommandProperties({ node, onUpdate }: CommandPropertySectionProps) {
  const { messages: { pbxConnection, pendingCall } } = useI18n();
  const { data, id } = node;
  const command = data.command;
  const usesCall = command !== 'Cancel' && command !== 'AcceptRefer' && command !== 'ReferCall' &&
    command !== 'MuteTransfer' && command !== 'UpdateWANIP';

  return (
    <div className="space-y-4">
      <CommandFields node={node} onUpdate={onUpdate} />
      {usesCall && (
        <label className="grid gap-1.5 text-sm font-medium">
          {pendingCall.callId}
          <Input value={data.callId ?? ''} placeholder={DEFAULT_CALL_ID}
            onChange={event => onUpdate({ callId: event.target.value || undefined })} />
        </label>
      )}
      {(command === 'MakeCall' || command === 'Answer') && (
        <div className="space-y-1 border-t pt-3 text-sm">
          <label className="flex min-h-7 items-center gap-2">
            <Checkbox checked={data.warnRtp !== false} onCheckedChange={warnRtp => onUpdate({ warnRtp })} />
            {pbxConnection.warnRtp}
          </label>
          <label className="flex min-h-7 items-center gap-2">
            <Checkbox aria-describedby={`${id}-record-hint`} checked={data.recordAudio === true}
              onCheckedChange={recordAudio => onUpdate({ recordAudio })} />
            {pbxConnection.recordAudio}
          </label>
          <p className="text-xs leading-5 text-muted-foreground" id={`${id}-record-hint`}>{pbxConnection.recordHint}</p>
        </div>
      )}
      <SipHeaderEditor data={data} onApply={sipHeaders => onUpdate({ sipHeaders })} />
    </div>
  );
}
