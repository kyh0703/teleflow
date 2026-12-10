import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getPbxPort, getPbxProfileLabel } from '@/features/settings/pbx-profile';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { isTrunkPoolNodeType, START_POOL_TITLE, TRUNK_POOL_TITLE, type StartPoolNode } from '../../types/scenario';
import { ValuesFileSection } from './values-file-section';

interface StartPoolPropertiesProps {
  node: StartPoolNode;
  onUpdate: (data: Partial<StartPoolNode['data']>) => void;
}

export function StartPoolProperties({ node, onUpdate }: StartPoolPropertiesProps) {
  const { data } = node;
  const isTrunkPool = isTrunkPoolNodeType(node.type);
  const sipInstances = usePbxInstances();
  const selectedPbxInstanceId = data.pbxInstanceId || data.serverId || 'none';
  const registerEnabled = !isTrunkPool && data.register !== false;
  const localEndpointEnabled = Boolean(data.useCustomLocalEndpoint);

  return (
    <div className="space-y-4 nodrag">
      <section className="space-y-3">
        <h4 className="text-base font-semibold text-foreground">{isTrunkPool ? TRUNK_POOL_TITLE : START_POOL_TITLE}</h4>
        {!isTrunkPool ? (
          <div className="grid grid-cols-2 gap-2">
          <div className="space-y-2">
            <Label htmlFor="startPoolStartDn">Start DN</Label>
            <Input
              id="startPoolStartDn"
              value={data.startDn || ''}
              onChange={(event) => onUpdate({ startDn: event.target.value })}
              placeholder="200010"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="startPoolEndDn">End DN</Label>
            <Input
              id="startPoolEndDn"
              value={data.endDn || ''}
              onChange={(event) => onUpdate({ endDn: event.target.value })}
              placeholder="200019"
            />
          </div>
        </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="startPoolAni">Caller ANI</Label>
            <Input id="startPoolAni" value={data.ani ?? ''} onChange={(event) => onUpdate({ ani: event.target.value })} />
          </div>
        )}

        {!isTrunkPool ? (
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
          <Label htmlFor="startPoolRegister">Register</Label>
          <Switch
            id="startPoolRegister"
            checked={registerEnabled}
            onCheckedChange={(checked) => onUpdate({ register: checked })}
          />
        </div>
        ) : null}
      </section>

      <Separator />

      <section className="space-y-3">
        <h4 className="text-base font-semibold text-foreground">Performance</h4>
        <div className="space-y-2">
          <div className="space-y-2">
            <Label htmlFor="startPoolCps">CPS</Label>
            <Input
              id="startPoolCps"
              value={String(data.cps ?? 1)}
              onChange={(event) => onUpdate({ cps: event.target.value })}
              inputMode="numeric"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="startPoolMaxCall">MAX_CALL</Label>
            <Input
              id="startPoolMaxCall"
              value={String(data.maxCall ?? 1)}
              onChange={(event) => onUpdate({ maxCall: event.target.value })}
              inputMode="numeric"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="startPoolConcurrency">CONCURRENCY</Label>
            <Input
              id="startPoolConcurrency"
              value={String(data.concurrencyCall ?? 1)}
              onChange={(event) => onUpdate({ concurrencyCall: event.target.value })}
              inputMode="numeric"
            />
          </div>
        </div>
      </section>

      <Separator />

      <ValuesFileSection data={data} onUpdate={onUpdate} />

      <Separator />

      <section className="space-y-3">
        <h4 className="text-base font-semibold text-foreground">Connection</h4>
        <div className="space-y-2">
          <Label htmlFor="startPoolPbxInstanceId">{isTrunkPool ? 'Trunk Peer' : 'Registrar'}</Label>
          <Select
            value={selectedPbxInstanceId}
            onValueChange={(value) =>
              onUpdate({
                pbxInstanceId: value === 'none' ? undefined : value,
                serverId: value === 'none' ? undefined : value,
              })
            }
          >
            <SelectTrigger id="startPoolPbxInstanceId">
              <SelectValue placeholder="Select SIP settings" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              {sipInstances.map((instance) => (
                <SelectItem key={instance.id} value={instance.id}>
                  {getPbxProfileLabel(instance)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {selectedPbxInstanceId === 'none' && data.pbxHost && (
          <p className="text-xs text-muted-foreground">{data.pbxHost}:{getPbxPort(data.pbxPort, data.pbxTransport)} · {data.pbxTransport || 'UDP'}</p>
        )}

        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
          <Label htmlFor="startPoolLocalEndpoint">Custom local endpoint</Label>
          <Switch
            id="startPoolLocalEndpoint"
            checked={localEndpointEnabled}
            onCheckedChange={(checked) =>
              onUpdate(
                checked
                  ? { useCustomLocalEndpoint: true }
                  : { useCustomLocalEndpoint: false, localIp: '', localPort: '' }
              )
            }
          />
        </div>

        {localEndpointEnabled ? (
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-2">
              <Label htmlFor="startPoolLocalIp">Local IP</Label>
              <Input
                id="startPoolLocalIp"
                value={data.localIp || ''}
                onChange={(event) => onUpdate({ localIp: event.target.value })}
                placeholder="100.100.108.141"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="startPoolLocalPort">Local Port</Label>
              <Input
                id="startPoolLocalPort"
                value={data.localPort || ''}
                onChange={(event) => onUpdate({ localPort: event.target.value })}
                inputMode="numeric"
                placeholder="8120"
              />
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
