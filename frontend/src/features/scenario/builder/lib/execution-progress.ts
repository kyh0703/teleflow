import type { Edge, Node } from '@xyflow/react';
import type { NodeExecutionState } from '@/features/execution/types/execution';
import { resolveInstanceAssignments } from './instance-assignment';

type InstanceExecutionState = 'running' | 'completed' | 'failed' | null;

function getNodeActivityScore(state?: NodeExecutionState): number {
  if (!state) {
    return -1;
  }

  return state.completedAt ?? state.startedAt ?? -1;
}

export function getIncomingProgressEdge(
  targetNodeId: string,
  edges: Edge[],
  nodeStates: Record<string, NodeExecutionState>
): Edge | null {
  const incomingEdges = edges.filter((edge) => edge.target === targetNodeId);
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

export function getSipInstanceExecutionState(
  instanceId: string,
  nodes: Node[],
  edges: Edge[],
  nodeStates: Record<string, NodeExecutionState>
): InstanceExecutionState {
  const { assignedInstanceIds } = resolveInstanceAssignments(nodes, edges);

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
