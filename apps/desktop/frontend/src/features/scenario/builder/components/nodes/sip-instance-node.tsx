import { useMemo } from 'react';
import type { NodeProps } from '@xyflow/react';
import { Network, Phone } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  useExecutionInstanceState,
  useExecutionInstanceStates,
  useExecutionNodeStates,
} from '@/features/execution/store/execution-store';
import { usePbxInstances, type PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { SipInstanceNode } from '../../types/scenario';
import { DEFAULT_CODECS } from '../../types/scenario';
import { isTrunkNodeType, START_NODE_TITLE, TRUNK_NODE_TITLE } from '../../types/scenario';
import { useFlowEditorEdges, useFlowEditorNodes, useFlowEditorValidationErrors } from '../../store/flow-editor-context';
import { getSipInstanceExecutionState } from '../../lib/execution-progress';
import { resolveInstanceAssignments } from '../../lib/instance-assignment';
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

function getRegisterRuntimeBadge(
  registerEnabled: boolean,
  instanceState?: { phase: 'register'; status: 'pending' | 'running' | 'completed' | 'failed' }
) {
  if (!registerEnabled || !instanceState || instanceState.phase !== 'register') {
    return null;
  }

  switch (instanceState.status) {
    case 'running':
      return (
        <Badge
          variant="outline"
          className="rounded-md border-[#d2d2d7] bg-[#fafafc] px-1.5 py-0.5 text-[10px] text-[#6e6e73] dark:border-white/14 dark:bg-[#2a2a2d] dark:text-white/72"
        >
          Registering
        </Badge>
      );
    case 'completed':
      return (
        <Badge
          variant="outline"
          className="rounded-md border-primary/20 bg-primary/[0.08] px-1.5 py-0.5 text-[10px] text-[var(--accent-text)]"
        >
          Registered
        </Badge>
      );
    case 'failed':
      return (
        <Badge
          variant="outline"
          className="rounded-md border-[#ffd0c7] bg-[#fff1ee] px-1.5 py-0.5 text-[10px] text-[#7a1f15] dark:border-[#7a1f15] dark:bg-[#2a1715] dark:text-[#ffb4a8]"
        >
          Register Failed
        </Badge>
      );
    default:
      return null;
  }
}

const registerSummaryBadgeClassName =
  'rounded-md border-primary/20 bg-primary/[0.08] px-1.5 py-0.5 text-[10px] text-[var(--accent-text)]';
const authSummaryBadgeClassName =
  'rounded-md border-[#d2d2d7] bg-[#fafafc] px-1.5 py-0.5 text-[10px] text-[#6e6e73] dark:border-white/14 dark:bg-[#2a2a2d] dark:text-white/72';

export function SipInstanceNode({ data, id, selected, type }: NodeProps<SipInstanceNode>) {
  const validationErrors = useFlowEditorValidationErrors();
  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const sipInstances = usePbxInstances();
  const hasError = validationErrors.some((error) => error.nodeId === id);
  const isTrunk = isTrunkNodeType(type);
  const registerEnabled = !isTrunk;
  const nodeStates = useExecutionNodeStates();
  const instanceStates = useExecutionInstanceStates();
  const instanceState = useExecutionInstanceState(id);
  const codecs = data.codecs && data.codecs.length > 0 ? data.codecs : DEFAULT_CODECS;
  const selectedPbxInstanceId = data.pbxInstanceId || data.serverId;
  const selectedSipInstance = selectedPbxInstanceId
    ? sipInstances.find((instance) => instance.id === selectedPbxInstanceId)
    : null;
  const assignedInstanceIds = useMemo(
    () => resolveInstanceAssignments(nodes, edges).assignedInstanceIds,
    [nodes, edges]
  );
  const sipLabel = selectedSipInstance ? getSipInstanceLabel(selectedSipInstance) : 'No SIP settings';
  const sipEndpoint = selectedSipInstance?.host
    ? `${selectedSipInstance.host}:${selectedSipInstance.port || '5060'}`
    : null;

  return (
    <NodeShell
      nodeId={id}
      title={isTrunk ? TRUNK_NODE_TITLE : START_NODE_TITLE}
      icon={isTrunk ? <Network className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
      tone="sipInstance"
      selected={selected}
      status={
        hasError
          ? 'error'
          : getSipInstanceExecutionState(
              id,
              registerEnabled,
              instanceStates,
              assignedInstanceIds,
              nodeStates
            )
      }
      headerBadge={getRegisterRuntimeBadge(registerEnabled, instanceState)}
      showTargetHandle={false}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {registerEnabled ? (
            <Badge
              variant="outline"
              className={registerSummaryBadgeClassName}
            >
              Register
            </Badge>
          ) : null}
          {registerEnabled && data.registerAuth ? (
            <Badge variant="outline" className={authSummaryBadgeClassName}>
              Auth
            </Badge>
          ) : null}
        </div>
        {!isTrunk ? (
          <div className="flex items-start justify-between gap-3 text-xs">
            <span className="pt-0.5 text-muted-foreground">DN</span>
            <span
              className="max-w-[148px] break-all text-right font-medium leading-5 text-card-foreground"
              title={data.dn || data.label || 'Not set'}
            >
              {data.dn || data.label || 'Not set'}
            </span>
          </div>
        ) : (
          <div className="flex items-start justify-between gap-3 text-xs">
            <span className="pt-0.5 text-muted-foreground">ANI</span>
            <span
              className="max-w-[148px] break-all text-right font-medium leading-5 text-card-foreground"
              title={data.ani || 'Not set'}
            >
              {data.ani || 'Not set'}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground">{isTrunk ? 'Trunk Peer' : 'Registrar'}</span>
          <span className="max-w-[148px] truncate font-medium text-card-foreground" title={sipLabel}>
            {sipLabel}
          </span>
        </div>
        {sipEndpoint ? (
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="text-muted-foreground">Endpoint</span>
            <span className="max-w-[148px] truncate font-medium text-card-foreground" title={sipEndpoint}>
              {sipEndpoint}
            </span>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground">Codecs</span>
          <span className="max-w-[148px] truncate font-medium text-card-foreground" title={codecs.join(', ')}>
            {codecs.join(', ')}
          </span>
        </div>
      </div>
    </NodeShell>
  );
}
