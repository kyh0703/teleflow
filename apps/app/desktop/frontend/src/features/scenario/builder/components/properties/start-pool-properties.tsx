import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getPbxPort, getPbxProfileLabel, isSecureSipTransport } from '@/features/settings/pbx-profile';
import { isSingleRegistration } from '@/features/settings/pbx-redundancy';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import { nodeMessages } from '../nodes/node-messages';
import { getPbxStartEndpoint, nodeRegistration, pbxProfileFields, resolvePbxProfile } from '../../lib/pbx-snapshot';
import { activeGraph } from '../../lib/active-graph';
import { getCommandDisplayNumber, normalizeCommandNumberUpdate } from '../../lib/command-number';
import { useFlowEditorActions, useFlowEditorEdges, useFlowEditorNodes } from '../../store/flow-editor-context';
import { getPoolRole, isRoleTemplate, isTrunkPoolNodeType, START_POOL_TITLE, TRUNK_POOL_TITLE, type CommandNode, type StartPoolNode } from '../../types/scenario';
import { CodecPriority } from './codec-list-item';
import { PoolPerformanceFields } from './pool-performance-fields';
import { ValuesFileSection } from './values-file-section';

interface StartPoolPropertiesProps {
  node: StartPoolNode;
  onUpdate: (data: Partial<StartPoolNode['data']>) => void;
}

function OutboundDestination({ poolId }: { poolId: string }) {
  const { messages } = useI18n();
  const { updateNodeData } = useFlowEditorActions();
  const { nodes, edges } = activeGraph(useFlowEditorNodes(), useFlowEditorEdges());
  const target = edges.find(edge => edge.source === poolId)?.target;
  const dial = nodes.find((step): step is CommandNode =>
    step.id === target && step.type === 'command' && step.data.command === 'MakeCall');
  if (!dial) return null;

  return (
    <div className="space-y-2">
      <Label htmlFor="poolTarget">{messages.poolRole.target}</Label>
      <Input
        id="poolTarget"
        value={getCommandDisplayNumber(dial.data) ?? ''}
        onChange={event => updateNodeData(dial.id, normalizeCommandNumberUpdate(event.target.value))}
      />
    </div>
  );
}

export function StartPoolProperties({ node, onUpdate }: StartPoolPropertiesProps) {
  const { data } = node;
  const { locale, messages } = useI18n();
  const { panel, sip } = nodeMessages[locale];
  const isTrunkPool = isTrunkPoolNodeType(node.type);
  const role = getPoolRole(node.type, data);
  const copy = messages.poolRole;
  const sipInstances = usePbxInstances();
  if (role && isRoleTemplate(node.type, data)) {
    return (
      <div className="nodrag space-y-4">
        <section className="space-y-3">
          <h4 className="text-base font-semibold text-foreground">{copy[role]}</h4>
          <div className="space-y-2">
            <Label htmlFor="templateName">{copy.templateName}</Label>
            <Input
              id="templateName"
              value={data.label ?? ''}
              placeholder={role.toUpperCase()}
              onChange={event => onUpdate({ label: event.target.value })}
            />
          </div>
          <p className="text-xs leading-5 text-muted-foreground">{role === 'uas' ? copy.uasSetup : copy.uacSetup}</p>
        </section>
        <Separator />
        <CodecPriority codecs={data.codecs} onChange={codecs => onUpdate({ codecs })} />
      </div>
    );
  }
  const endpoint = getPbxStartEndpoint(data, sipInstances);
  const profile = resolvePbxProfile(data, sipInstances);
  const selectedPbxInstanceId = role ? profile?.id ?? '' : data.pbxInstanceId || data.serverId || 'none';
  const registration = nodeRegistration(node, profile, sipInstances);
  const registerEnabled = !isTrunkPool && data.register !== false;
  const localEndpointEnabled = Boolean(data.useCustomLocalEndpoint);
  const poolTransport = (profile?.transport || data.pbxTransport || 'UDP').toUpperCase();
  const srtpSupported = isSecureSipTransport(poolTransport);
  const loadFields = role !== 'uas' && (
    <>
      <Separator />
      <PoolPerformanceFields key={node.id} data={data} onUpdate={onUpdate} />
      {!(role === 'uac' && data.dispatch) && (
        <>
          <Separator />
          <ValuesFileSection data={data} onUpdate={onUpdate} />
        </>
      )}
    </>
  );

  return (
    <div className="space-y-4 nodrag">
      <section className="space-y-3">
        <h4 className="text-base font-semibold text-foreground">{role ? copy[role] : isTrunkPool ? TRUNK_POOL_TITLE : START_POOL_TITLE}</h4>
        {role && <p className="text-xs leading-5 text-muted-foreground">{role === 'uas' ? copy.uasHint : copy.uacHint}</p>}
        {!isTrunkPool ? (
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-2">
              <Label htmlFor="startPoolStartDn">{panel.startDn}</Label>
              <Input
                id="startPoolStartDn"
                value={data.startDn || ''}
                onChange={(event) => onUpdate({ startDn: event.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="startPoolEndDn">{panel.endDn}</Label>
              <Input
                id="startPoolEndDn"
                value={data.endDn || ''}
                onChange={(event) => onUpdate({ endDn: event.target.value })}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="startPoolAni">{panel.callerAni}</Label>
            <Input id="startPoolAni" value={data.ani ?? ''} onChange={(event) => onUpdate({ ani: event.target.value })} />
          </div>
        )}

        {role === 'uac' && <OutboundDestination poolId={node.id} />}
        {role ? (
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
            <Label htmlFor="poolStartPaused">{copy.manualLabel}</Label>
            <Switch
              id="poolStartPaused"
              checked={data.startPaused === true}
              onCheckedChange={startPaused => onUpdate({ startPaused })}
            />
          </div>
        ) : !isTrunkPool ? (
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
            <Label htmlFor="startPoolRegister">{sip.register}</Label>
            <Switch
              id="startPoolRegister"
              checked={registerEnabled}
              onCheckedChange={(checked) => onUpdate({ register: checked })}
            />
          </div>
        ) : null}
      </section>

      {!role && loadFields}
      <Separator />

      <section className="space-y-3">
        <h4 className="text-base font-semibold text-foreground">{messages.sipInstanceProperties.connectionTitle}</h4>
        <div className="space-y-2">
          <Label htmlFor="startPoolPbxInstanceId">{isTrunkPool ? sip.trunkPeer : sip.registrar}</Label>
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
              <SelectValue placeholder={messages.sipInstanceProperties.sipSettingsPlaceholder} />
            </SelectTrigger>
            <SelectContent>
              {!role && <SelectItem value="none">{panel.none}</SelectItem>}
              {sipInstances.map((instance) => (
                <SelectItem key={instance.id} value={instance.id} disabled={!isSingleRegistration(instance.registrationPolicy)}>
                  {getPbxProfileLabel(instance)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {endpoint && <p className="wrap-anywhere text-xs text-muted-foreground">{endpoint}</p>}
        {role && !endpoint && !sipInstances.length && (
          <p className="text-xs text-muted-foreground">{messages.sipInstanceProperties.noSipInstanceHint}</p>
        )}
        {role && <p className="text-xs leading-5 text-muted-foreground">{copy.credentials}</p>}
        {profile && registration.issue === 'singleConsentRequired' && (
          <>
            <p role="alert" className="text-xs text-destructive">{messages.pbxConnection.singleConsentRequired}</p>
            <Button type="button" size="sm" onClick={() => onUpdate(pbxProfileFields(profile, registration.settings))}>
              {messages.pbxConnection.authorizeSingle} · {profile.host}:{getPbxPort(profile.port, profile.transport)}
            </Button>
          </>
        )}

        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
          <Label htmlFor="startPoolSrtp">{messages.sipInstanceProperties.srtpLabel}</Label>
          <Switch
            id="startPoolSrtp"
            disabled={!srtpSupported}
            checked={srtpSupported && data.srtp === true}
            onCheckedChange={checked => onUpdate({ srtp: srtpSupported && checked })}
          />
        </div>

        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
          <Label htmlFor="startPoolLocalEndpoint">{panel.customLocal}</Label>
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
              <Label htmlFor="startPoolLocalIp">{panel.localIp}</Label>
              <Input
                id="startPoolLocalIp"
                value={data.localIp || ''}
                onChange={(event) => onUpdate({ localIp: event.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="startPoolLocalPort">{panel.localPort}</Label>
              <Input
                id="startPoolLocalPort"
                value={data.localPort || ''}
                onChange={(event) => onUpdate({ localPort: event.target.value })}
                inputMode="numeric"
              />
            </div>
          </div>
        ) : null}
      </section>
      {role && loadFields}
    </div>
  );
}
