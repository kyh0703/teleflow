import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { usePbxInstances, type PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import type { SipInstanceNode } from '../../types/scenario';
import { DEFAULT_CODECS, isDefaultStartNodeLabel, isTrunkNodeType } from '../../types/scenario';
import { getLocalEndpointMode, type LocalEndpointMode } from '../../lib/local-endpoint';
import { CodecListItem } from './codec-list-item';

interface SipInstancePropertiesProps {
  node: SipInstanceNode;
  onUpdate: (data: Partial<SipInstanceNode['data']>) => void;
}

function getSipInstanceLabel(instance: PbxInstanceSettings) {
  if (instance.name.trim()) {
    return instance.name;
  }

  if (instance.host.trim()) {
    return `${instance.host}:${instance.port || '5060'}`;
  }

  return 'Unnamed SIP';
}

export function SipInstanceProperties({ node, onUpdate }: SipInstancePropertiesProps) {
  const { data } = node;
  const sipInstances = usePbxInstances();
  const { messages } = useI18n();
  const copy = messages.sipInstanceProperties;
  const nodeLabel = typeof data.label === 'string' ? data.label.trim() : '';
  const isTrunk = isTrunkNodeType(node.type);
  const numberValue = data.dn || (nodeLabel && !isDefaultStartNodeLabel(nodeLabel) ? nodeLabel : '');
  const selectedPbxInstanceId = data.pbxInstanceId || data.serverId || 'none';
  const registerEnabled = !isTrunk && data.register !== false;
  const registerAuthEnabled = registerEnabled && Boolean(data.registerAuth);
  const localEndpointMode = getLocalEndpointMode(data);
  const localEndpointEnabled = localEndpointMode === 'manual';

  const moveCodec = (fromIndex: number, toIndex: number) => {
    const currentCodecs = data.codecs && data.codecs.length > 0 ? data.codecs : [...DEFAULT_CODECS];
    const newCodecs = [...currentCodecs];
    const [removed] = newCodecs.splice(fromIndex, 1);
    newCodecs.splice(toIndex, 0, removed);
    onUpdate({ codecs: newCodecs });
  };

  const displayCodecs = data.codecs && data.codecs.length > 0 ? data.codecs : DEFAULT_CODECS;

  return (
    <div className="space-y-4 nodrag">
      {!isTrunk ? (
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
              onUpdate({ dn: value, label: value });
            }}
            placeholder="Enter DN"
          />
        </div>

        <Separator />

        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
          <div>
            <Label htmlFor="register-enabled">Register</Label>
          </div>
          <Switch
            id="register-enabled"
            checked={registerEnabled}
            onCheckedChange={(checked) =>
              onUpdate(
                checked
                  ? { register: true }
                  : {
                      register: false,
                      registerAuth: false,
                      authId: '',
                      authPassword: '',
                    }
              )
            }
          />
        </div>

        {registerEnabled ? (
          <div className="space-y-3 rounded-lg border border-border px-3 py-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="register-auth-enabled">{copy.registerAuthLabel}</Label>
              </div>
              <Switch
                id="register-auth-enabled"
                checked={registerAuthEnabled}
                onCheckedChange={(checked) =>
                  onUpdate(
                    checked
                      ? { registerAuth: true }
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
                  <Label htmlFor="authId">아이디</Label>
                  <Input
                    id="authId"
                    value={data.authId || ''}
                    onChange={(e) => onUpdate({ authId: e.target.value })}
                    placeholder="auth-user"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="authPassword">패스워드</Label>
                  <Input
                    id="authPassword"
                    type="password"
                    value={data.authPassword || ''}
                    onChange={(e) => onUpdate({ authPassword: e.target.value })}
                    placeholder="password"
                  />
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        </section>
      ) : null}

      {!isTrunk ? <Separator /> : null}

      <section className="space-y-3">
        <div className="space-y-1">
          <h4 className="text-base font-semibold text-foreground">{copy.localEndpointTitle}</h4>
        </div>

        <div className="space-y-2">
          <Label htmlFor="local-endpoint-mode">{copy.localEndpointModeLabel}</Label>
          <Select
            value={localEndpointMode}
            onValueChange={(value) =>
              onUpdate(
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
              onChange={(e) => onUpdate({ localPort: e.target.value, localIp: '' })}
              inputMode="numeric"
              placeholder="8100"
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
          <Label htmlFor="pbxInstanceId">{isTrunk ? 'Trunk Peer' : 'Registrar'}</Label>
          <Select
            value={selectedPbxInstanceId}
            onValueChange={(value) =>
              onUpdate({
                pbxInstanceId: value === 'none' ? undefined : value,
                serverId: value === 'none' ? undefined : value,
              })
            }
          >
            <SelectTrigger id="pbxInstanceId">
              <SelectValue placeholder={copy.sipSettingsPlaceholder} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              {sipInstances.map((instance) => (
                <SelectItem key={instance.id} value={instance.id}>
                  {getSipInstanceLabel(instance)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {sipInstances.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {copy.noSipInstanceHint}
            </p>
          ) : null}
        </div>
      </section>

      <Separator />

      <section className="space-y-3">
        <div className="space-y-1">
          <h4 className="text-base font-semibold text-foreground">{copy.codecsTitle}</h4>
        </div>

        <div className="space-y-2">
          {displayCodecs.map((codec, index) => (
            <CodecListItem key={codec} codec={codec} index={index} onMove={moveCodec} />
          ))}
        </div>
      </section>
    </div>
  );
}
