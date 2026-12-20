import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getPbxPort, getPbxProfileLabel, isSecureSipTransport } from '@/features/settings/pbx-profile';
import { isSingleRegistration, pbxPairLabel } from '@/features/settings/pbx-redundancy';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import type { SipInstanceNode } from '../../types/scenario';
import { isDefaultStartNodeLabel, isTrunkNodeType, isWebSocketServer } from '../../types/scenario';
import { WebSocketServerFields } from '../../../components/scenario-fields';
import { getLocalEndpointMode, type LocalEndpointMode } from '../../lib/local-endpoint';
import { getPbxStartEndpoint, nodeRegistration, pbxProfileFields, resolvePbxProfile } from '../../lib/pbx-snapshot';
import { nodeMessages } from '../nodes/node-messages';
import { CodecPriority } from './codec-list-item';
import { RegistrationTarget, TerminalSettings } from '@/features/phone/terminal-settings';

interface SipInstancePropertiesProps {
  node: SipInstanceNode;
  onUpdate: (data: Partial<SipInstanceNode['data']>) => void;
}

export function SipInstanceProperties({ node, onUpdate }: SipInstancePropertiesProps) {
  const { data } = node;
  const sipInstances = usePbxInstances();
  const { locale, messages } = useI18n();
  const { panel, sip } = nodeMessages[locale];
  if (isWebSocketServer(data)) {
    return (
      <section className="nodrag space-y-3">
        <h4 className="text-base font-semibold text-foreground">{messages.webSocketServer.title}</h4>
        <WebSocketServerFields
          key={node.id}
          data={data}
          onUpdate={(patch) => onUpdate(patch.dn === undefined ? patch : { ...patch, label: `WebSocket · ${patch.dn}` })}
        />
      </section>
    );
  }

  const copy = messages.sipInstanceProperties;
  const nodeLabel = typeof data.label === 'string' ? data.label.trim() : '';
  const isTrunk = isTrunkNodeType(node.type);
  const numberValue = data.dn || (nodeLabel && !isDefaultStartNodeLabel(nodeLabel) ? nodeLabel : '');
  const selectedPbxInstanceId = data.pbxInstanceId || data.serverId || 'none';
  const profile = resolvePbxProfile(data, sipInstances);
  const pairing = nodeRegistration(node, profile, sipInstances);
  const nodeTransport = (profile?.transport || data.pbxTransport || 'UDP').toUpperCase();
  const srtpSupported = isSecureSipTransport(nodeTransport);
  const endpoint = profile && pairing.settings?.secondaryHost
    ? pbxPairLabel(profile, pairing.settings)
    : getPbxStartEndpoint(data, sipInstances);
  const registerEnabled = !isTrunk;
  const registerAuthEnabled = registerEnabled && Boolean(data.registerAuth);
  const localEndpointMode = getLocalEndpointMode(data);
  const localEndpointEnabled = localEndpointMode === 'manual';
  const updateNodeData = (patch: Partial<SipInstanceNode['data']>) => {
    onUpdate(isTrunk ? patch : { ...patch, register: true });
  };

  return (
    <div className="space-y-4 nodrag">
      {isTrunk ? (
        <section className="space-y-3">
          <div className="space-y-1">
            <h4 className="text-base font-semibold text-foreground">{panel.aniSettings}</h4>
          </div>

          <div className="space-y-2">
            <Label htmlFor="ani">ANI</Label>
            <Input
              id="ani"
              value={data.ani || ''}
              onChange={(e) => updateNodeData({ ani: e.target.value })}
              placeholder={panel.enterAni}
            />
          </div>
        </section>
      ) : (
        <section className="space-y-3">
          <div className="space-y-1">
            <h4 className="text-base font-semibold text-foreground">{copy.basicInfoTitle}</h4>
          </div>

          <div className="space-y-2">
            <Label htmlFor="dn">DN</Label>
            <Input
              id="dn"
              value={numberValue}
              onChange={(e) => {
                const value = e.target.value;
                updateNodeData({ dn: value, label: value });
              }}
              placeholder={panel.enterDn}
            />
          </div>

          {registerEnabled ? (
            <div className="space-y-3 rounded-lg border border-border px-3 py-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor="register-auth-enabled">
                    {pairing.settings?.secondaryHost && !pairing.issue ? messages.pbxConnection.sharedCredentials : copy.registerAuthLabel}
                  </Label>
                </div>
                <Switch
                  id="register-auth-enabled"
                  checked={registerAuthEnabled}
                  onCheckedChange={(checked) =>
                    updateNodeData(
                      checked
                        ? {
                            registerAuth: true,
                            ...(profile && pairing.settings?.secondaryHost && pbxProfileFields(profile, pairing.settings)),
                          }
                        : {
                            registerAuth: false,
                            authId: '',
                            authPassword: '',
                          }
                    )
                  }
                />
              </div>

              {registerAuthEnabled ? (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <Label htmlFor="authId">{messages.pbxConnection.authId}</Label>
                    <Input
                      id="authId"
                      value={data.authId || ''}
                      onChange={(e) => updateNodeData({ authId: e.target.value })}
                      autoComplete="off"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="authPassword">{messages.pbxConnection.password}</Label>
                    <Input
                      id="authPassword"
                      type="password"
                      value={data.authPassword || ''}
                      onChange={(e) => updateNodeData({ authPassword: e.target.value })}
                      autoComplete="off"
                    />
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      )}

      <Separator />

      <section className="space-y-3">
        <div className="space-y-1">
          <h4 className="text-base font-semibold text-foreground">{copy.localEndpointTitle}</h4>
        </div>

        <div className="space-y-2">
          <Label htmlFor="local-endpoint-mode">{copy.localEndpointModeLabel}</Label>
          <Select
            value={localEndpointMode}
            onValueChange={(value) =>
              updateNodeData(
                (value as LocalEndpointMode) === 'manual'
                  ? { useCustomLocalEndpoint: true, localIp: '' }
                  : { useCustomLocalEndpoint: false, localIp: '', localPort: '' }
              )
            }
          >
            <SelectTrigger id="local-endpoint-mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">{copy.autoLocalEndpointLabel}</SelectItem>
              <SelectItem value="manual">{copy.manualLocalEndpointLabel}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {localEndpointEnabled ? (
          <div className="space-y-2">
            <Label htmlFor="localPort">{copy.localPortLabel}</Label>
            <Input
              id="localPort"
              value={data.localPort || ''}
              onChange={(e) => updateNodeData({ localPort: e.target.value, localIp: '' })}
              inputMode="numeric"
            />
          </div>
        ) : null}
      </section>

      <Separator />

      <section className="space-y-3">
        <div className="space-y-1">
          <h4 className="text-base font-semibold text-foreground">{copy.connectionTitle}</h4>
        </div>

        <div className="space-y-2">
          <Label htmlFor="pbxInstanceId">{isTrunk ? sip.trunkPeer : sip.registrar}</Label>
          <Select
            value={selectedPbxInstanceId}
            onValueChange={(value) =>
              updateNodeData({
                pbxInstanceId: value === 'none' ? undefined : value,
                serverId: value === 'none' ? undefined : value,
                ...(registerEnabled && {
                  additionalPbxId: undefined, registrationPolicy: 'single' as const,
                  secondaryHost: undefined, secondaryPort: undefined, secondaryRegisterIntervalSeconds: undefined, manualFailback: undefined,
                }),
              })
            }
          >
            <SelectTrigger id="pbxInstanceId">
              <SelectValue placeholder={copy.sipSettingsPlaceholder} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{panel.none}</SelectItem>
              {sipInstances.map((instance) => (
                <SelectItem key={instance.id} value={instance.id} disabled={isTrunk && !isSingleRegistration(instance.registrationPolicy)}>
                  {getPbxProfileLabel(instance)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {registerEnabled && profile && !data.loopbackPeerId && (
            <RegistrationTarget primary={profile} profiles={sipInstances} value={data.additionalPbxId ?? ''}
              onChange={additionalPbxId => updateNodeData(additionalPbxId ? {
                additionalPbxId, pbxInstanceId: profile.id, serverId: profile.id,
              } : {
                additionalPbxId: undefined, registrationPolicy: 'single', secondaryHost: undefined,
                secondaryPort: undefined, secondaryRegisterIntervalSeconds: undefined, manualFailback: undefined,
              })} />
          )}
          {endpoint ? (
            <p className="wrap-anywhere text-xs text-muted-foreground">{endpoint}</p>
          ) : sipInstances.length === 0 ? (
            <p className="text-xs text-muted-foreground">{copy.noSipInstanceHint}</p>
          ) : null}
          {pairing.settings?.registrationPolicy && pairing.settings.registrationPolicy !== 'single' && <p className="wrap-anywhere text-xs">
            {messages.pbxConnection[pairing.settings.registrationPolicy]}
            {pairing.settings.manualFailback && ` · ${messages.pbxConnection.manualFailback}`}
            {!profile && ` · ${pairing.settings.secondaryHost}:${pairing.settings.secondaryPort}`}
          </p>}
          {pairing.issue && <p role="alert" className="text-xs text-destructive">{messages.pbxConnection[pairing.issue]}</p>}
          {pairing.issue === 'singleConsentRequired' && profile && (
            <Button type="button" size="sm" onClick={() => updateNodeData(pbxProfileFields(profile, pairing.settings))}>
              {messages.pbxConnection.authorizeSingle} · {profile.host}:{getPbxPort(profile.port, profile.transport)}
            </Button>
          )}
          {pairing.issue === 'pairConsentRequired' && profile && (
            <Button type="button" size="sm" onClick={() => updateNodeData(pbxProfileFields(profile, pairing.settings))}>
              {messages.pbxConnection.authorizePair}
            </Button>
          )}
        </div>
      </section>

      <Separator />

      <section className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
        <Label htmlFor="node-srtp">{copy.srtpLabel}</Label>
        <Switch
          id="node-srtp"
          disabled={!srtpSupported}
          checked={srtpSupported && data.srtp === true}
          onCheckedChange={checked => updateNodeData({ srtp: srtpSupported && checked })}
        />
      </section>

      {registerEnabled && !data.loopbackPeerId && <TerminalSettings value={data} onChange={updateNodeData} />}

      <CodecPriority codecs={data.codecs} onChange={codecs => updateNodeData({ codecs })} />
    </div>
  );
}
