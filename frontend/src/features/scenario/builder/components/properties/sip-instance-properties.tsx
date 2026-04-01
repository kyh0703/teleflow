import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { usePbxInstances, type PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { SipInstanceNode } from '../../types/scenario';
import { DEFAULT_CODECS } from '../../types/scenario';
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
  const numberValue = data.dn || (data.label && data.label !== 'SIP Instance' ? data.label : '');
  const selectedPbxInstanceId = data.pbxInstanceId || data.serverId || 'none';
  const registerEnabled = Boolean(data.register);
  const registerAuthEnabled = registerEnabled && Boolean(data.registerAuth);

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
      <section className="space-y-3">
        <div className="space-y-1">
          <h4 className="text-base font-semibold text-foreground">기본 정보</h4>
        </div>

        <div className="space-y-2">
          <Label htmlFor="dn">Number</Label>
          <Input
            id="dn"
            value={numberValue}
            onChange={(e) => {
              const value = e.target.value;
              onUpdate({ dn: value, label: value });
            }}
            placeholder="4300"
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
                <Label htmlFor="register-auth-enabled">인증 사용</Label>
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
                  <Label htmlFor="authId">ID</Label>
                  <Input
                    id="authId"
                    value={data.authId || ''}
                    onChange={(e) => onUpdate({ authId: e.target.value })}
                    placeholder="auth-user"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="authPassword">PWD</Label>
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

      <Separator />

      <section className="space-y-3">
        <div className="space-y-1">
          <h4 className="text-base font-semibold text-foreground">연결 설정</h4>
        </div>

        <div className="space-y-2">
          <Label htmlFor="pbxInstanceId">SIP Instance</Label>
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
              <SelectValue placeholder="Select SIP instance..." />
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
              Settings에서 SIP 인스턴스를 먼저 추가해 주세요.
            </p>
          ) : null}
        </div>
      </section>

      <Separator />

      <section className="space-y-3">
        <div className="space-y-1">
          <h4 className="text-base font-semibold text-foreground">코덱 우선순위</h4>
        </div>

        <div className="space-y-2">
          <Label>Preferred Codecs</Label>
          <p className="text-xs text-muted-foreground">Drag to reorder priority.</p>
          <div className="space-y-2">
            {displayCodecs.map((codec, index) => (
              <CodecListItem key={codec} codec={codec} index={index} onMove={moveCodec} />
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
