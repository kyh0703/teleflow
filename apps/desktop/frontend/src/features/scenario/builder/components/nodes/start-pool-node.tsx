import type { NodeProps } from '@xyflow/react';
import { Gauge } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useExecutionActionLogs } from '@/features/execution/store/execution-store';
import { usePbxInstances, type PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { StartPoolNode as StartPoolNodeType } from '../../types/scenario';
import { isTrunkPoolNodeType, START_POOL_TITLE, TRUNK_POOL_TITLE } from '../../types/scenario';
import { useFlowEditorValidationErrors } from '../../store/flow-editor-context';
import { NodeShell } from './node-shell';

function getSipInstanceLabel(instance: PbxInstanceSettings) {
  if (instance.name.trim()) {
    return instance.name;
  }

  if (instance.host.trim()) {
    return `${instance.host}:${instance.port || '5060'}`;
  }

  return 'Unnamed SIP';
}

const summaryBadgeClassName =
  'rounded-md border-primary/20 bg-primary/[0.08] px-1.5 py-0.5 text-[10px] text-[var(--accent-text)]';

export function StartPoolNode({ data, id, selected, type }: NodeProps<StartPoolNodeType>) {
  const validationErrors = useFlowEditorValidationErrors();
  const actionLogs = useExecutionActionLogs();
  const sipInstances = usePbxInstances();
  const hasError = validationErrors.some((error) => error.nodeId === id);
  const isTrunkPool = isTrunkPoolNodeType(type);
  const registerEnabled = !isTrunkPool && data.register !== false;
  const selectedPbxInstanceId = data.pbxInstanceId || data.serverId;
  const selectedSipInstance = selectedPbxInstanceId
    ? sipInstances.find((instance) => instance.id === selectedPbxInstanceId)
    : null;
  const sipLabel = selectedSipInstance ? getSipInstanceLabel(selectedSipInstance) : 'No SIP settings';
  const rangeLabel = data.startDn && data.endDn
      ? `${data.startDn}-${data.endDn}`
      : 'Not set';
  const endpointLabel = data.useCustomLocalEndpoint && data.localPort ? `:${data.localPort}` : 'Auto';
  const attemptedCalls = actionLogs.filter(
    (log) => log.instanceId === id && (log.message.startsWith('Phone Pool call ') || log.message.startsWith('Trunk Pool call ') || log.message.startsWith('Start Pool call '))
  ).length;

  return (
    <NodeShell
      nodeId={id}
      title={isTrunkPool ? TRUNK_POOL_TITLE : START_POOL_TITLE}
      icon={<Gauge className="h-4 w-4" />}
      tone="sipInstance"
      selected={selected}
      status={hasError ? 'error' : null}
      showTargetHandle={false}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {registerEnabled ? (
            <Badge variant="outline" className={summaryBadgeClassName}>
              Register
            </Badge>
          ) : null}
          <Badge variant="outline" className={summaryBadgeClassName}>
            CPS {data.cps ?? 1}
          </Badge>
        </div>
        {!isTrunkPool ? (
          <div className="flex items-start justify-between gap-3 text-xs">
            <span className="pt-0.5 text-muted-foreground">DN Range</span>
            <span className="max-w-[148px] break-all text-right font-medium leading-5 text-card-foreground">
              {rangeLabel}
            </span>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground">Calls</span>
          <span className="max-w-[148px] truncate font-medium text-card-foreground">
            {attemptedCalls}/{data.maxCall ?? 1} / con {data.concurrencyCall ?? 1}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground">{isTrunkPool ? 'Trunk Peer' : 'Registrar'}</span>
          <span className="max-w-[148px] truncate font-medium text-card-foreground" title={sipLabel}>
            {sipLabel}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground">Local</span>
          <span className="max-w-[148px] truncate font-medium text-card-foreground" title={endpointLabel}>
            {endpointLabel}
          </span>
        </div>
      </div>
    </NodeShell>
  );
}
