import { useId, useState, type ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { getPbxPemPathIssue, isPbxPemPath, isValidWebSocketPath } from '@/features/settings/pbx-profile';
import { useI18n } from '@/lib/i18n/provider';
import { getPbxStartEndpoint } from '../builder/lib/pbx-snapshot';
import type { SipInstanceNodeData } from '../builder/types/scenario';

export const selectClassName = 'h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}

type ServerFields = Pick<SipInstanceNodeData,
  'dn' | 'wsPeerDn' | 'pbxTransport' | 'localPort' | 'wsPath' | 'tlsCertFile' | 'tlsKeyFile' | 'wsWebRTC'
>;

const noProfiles = [] as const;
const listenerPorts = { WS: '8080', WSS: '8443' };

export function WebSocketTemplateFields() {
  const [data, setData] = useState<ServerFields>({
    dn: '100', wsPeerDn: '200', pbxTransport: 'WS', localPort: listenerPorts.WS, wsPath: '/sip',
  });
  return <WebSocketServerFields data={data} onUpdate={(patch) => setData((current) => ({ ...current, ...patch }))} />;
}

export function WebSocketServerFields({ data, onUpdate }: {
  data: ServerFields;
  onUpdate: (patch: ServerFields) => void;
}) {
  const { messages } = useI18n();
  const copy = messages.webSocketServer;
  const { security } = messages.settingsSip;
  const mediaHintId = useId();
  const transportLabel = messages.scenarioTree.createModal.fields.transport;
  const transport = data.pbxTransport?.trim().toUpperCase() === 'WSS' ? 'WSS' : 'WS';
  const path = data.wsPath ?? '';
  const validPath = isValidWebSocketPath(path);
  const endpoint = validPath && getPbxStartEndpoint(data, noProfiles);

  const changeTransport = (next: 'WS' | 'WSS') => {
    const localPort = data.localPort && data.localPort !== listenerPorts[transport] ? data.localPort : listenerPorts[next];
    onUpdate({
      pbxTransport: next, localPort,
      ...(next === 'WS' && { tlsCertFile: undefined, tlsKeyFile: undefined }),
    });
  };

  return (
    <div className="@container grid min-w-0 gap-3">
      <div className="grid grid-cols-2 items-end gap-3">
        <Field label={copy.myNumber}>
          <Input name="extension" inputMode="numeric" pattern="[0-9]+" value={data.dn ?? ''} required
            onChange={(event) => onUpdate({ dn: event.target.value })} />
        </Field>
        <Field label={copy.peerNumber}>
          <Input name="wsPeerDn" inputMode="numeric" pattern="[0-9]+" value={data.wsPeerDn ?? ''} required
            onChange={(event) => onUpdate({ wsPeerDn: event.target.value })} />
        </Field>
      </div>
      <div className="grid grid-cols-2 items-end gap-3 @sm:grid-cols-[1fr_1fr_2fr]">
        <Field label={transportLabel}>
          <SelectField className={selectClassName} name="transport" aria-label={transportLabel} value={transport}
            onValueChange={(value) => changeTransport(value === 'WSS' ? 'WSS' : 'WS')}>
            <SelectOption value="WS">WS</SelectOption>
            <SelectOption value="WSS">WSS</SelectOption>
          </SelectField>
        </Field>
        <Field label={copy.localPort}>
          <Input name="localPort" type="number" min={1} max={65535} value={data.localPort ?? ''} required
            onChange={(event) => onUpdate({ localPort: event.target.value })} />
        </Field>
        <div className="col-span-2 min-w-0 @sm:col-span-1">
          <Field label={messages.pbxConnection.wsPathLabel}>
            <Input name="wsPath" value={path} placeholder="/" maxLength={1024} autoComplete="off" spellCheck={false}
              aria-invalid={!validPath} onChange={(event) => {
                const next = event.target.value;
                event.currentTarget.setCustomValidity(isValidWebSocketPath(next) ? '' : messages.pbxConnection.wsPathInvalid);
                onUpdate({ wsPath: next });
              }} />
          </Field>
        </div>
      </div>
      <div className="grid min-w-0 gap-1 text-xs text-muted-foreground">
        {endpoint ? (
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
            <span>{copy.url}</span>
            <code className="select-text wrap-anywhere text-sm font-medium text-foreground">{endpoint}</code>
          </div>
        ) : (
          <p className="text-destructive" role="alert">
            {validPath ? messages.settingsSip.nat.portInvalid : messages.pbxConnection.wsPathInvalid}
          </p>
        )}
        <p>{copy.registrationHint}</p>
      </div>
      {transport === 'WSS' && (
        <div className="grid min-w-0 items-end gap-3 @sm:grid-cols-2">
          {(['tlsCertFile', 'tlsKeyFile'] as const).map((field) => (
            <Field key={field} label={field === 'tlsCertFile' ? security.certFileLabel : security.keyFileLabel}>
              <Input name={field} value={data[field] ?? ''} autoComplete="off" spellCheck={false} required
                onChange={(event) => {
                  const value = event.target.value;
                  const issue = getPbxPemPathIssue(field, value);
                  event.currentTarget.setCustomValidity(issue ? security[issue] : '');
                  onUpdate({ [field]: isPbxPemPath(value) ? value : '' });
                }} />
            </Field>
          ))}
          <p className="text-xs text-muted-foreground @sm:col-span-2">{copy.pemHint}</p>
        </div>
      )}
      <div className="space-y-1 border-t border-border pt-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox name="wsWebRTC" aria-describedby={mediaHintId}
            checked={data.wsWebRTC === true} onCheckedChange={(wsWebRTC) => onUpdate({ wsWebRTC })} />
          {copy.browser}
        </label>
        <p id={mediaHintId} className="text-xs text-muted-foreground">{copy.mediaHint}</p>
      </div>
    </div>
  );
}
