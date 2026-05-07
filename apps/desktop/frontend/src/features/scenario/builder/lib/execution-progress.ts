import type { Edge } from '@xyflow/react';
import type {
  InstanceExecutionState,
  NodeExecutionState,
} from '@/features/execution/types/execution';

type NodeShellExecutionState = 'running' | 'completed' | 'failed' | null;

function getNodeActivityScore(state?: NodeExecutionState): number {
  if (!state) {
    return -1;
  }

  return state.completedAt ?? state.startedAt ?? -1;
}

export function getIncomingProgressEdge(
  targetNodeId: string,
  incomingEdgesByTarget: Map<string, Edge[]>,
  nodeStates: Record<string, NodeExecutionState>
): Edge | null {
  const incomingEdges = incomingEdgesByTarget.get(targetNodeId) ?? [];
  if (incomingEdges.length === 0) {
    return null;
  }

  if (incomingEdges.length === 1) {
    return incomingEdges[0];
  }

  return [...incomingEdges].sort((left, right) => {
    const rightScore = getNodeActivityScore(nodeStates[right.source]);
    const leftScore = getNodeActivityScore(nodeStates[left.source]);
    return rightScore - leftScore;
  })[0] ?? null;
}

function getAssignedChainExecutionState(
  instanceId: string,
  assignedInstanceIds: Map<string, string>,
  nodeStates: Record<string, NodeExecutionState>
): NodeShellExecutionState {
  let hasCompleted = false;
  let hasFailed = false;

  for (const [nodeId, state] of Object.entries(nodeStates)) {
    if (assignedInstanceIds.get(nodeId) !== instanceId) {
      continue;
    }

    if (state.status === 'running') {
      return 'running';
    }

    if (state.status === 'failed') {
      hasFailed = true;
      continue;
    }

    if (state.status === 'completed') {
      hasCompleted = true;
    }
  }

  if (hasFailed) {
    return 'failed';
  }

  if (hasCompleted) {
    return 'completed';
  }

  return null;
}

export function getSipInstanceExecutionState(
  instanceId: string,
  registerEnabled: boolean,
  instanceStates: Record<string, InstanceExecutionState>,
  assignedInstanceIds: Map<string, string>,
  nodeStates: Record<string, NodeExecutionState>
): NodeShellExecutionState {
  if (registerEnabled) {
    switch (instanceStates[instanceId]?.status) {
      case 'running':
      case 'completed':
      case 'failed':
        return instanceStates[instanceId].status;
      default:
        return null;
    }
  }

  return getAssignedChainExecutionState(instanceId, assignedInstanceIds, nodeStates);
}
