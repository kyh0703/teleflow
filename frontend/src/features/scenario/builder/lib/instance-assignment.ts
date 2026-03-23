import type { Edge, Node } from '@xyflow/react';

export interface InstanceAssignmentResult {
  assignedInstanceIds: Map<string, string>;
  conflicts: Map<string, string[]>;
}

function isCommandOrEvent(node: Node | undefined): boolean {
  return node?.type === 'command' || node?.type === 'event';
}

function getIncomingNumber(node: Node): string {
  if (node.type !== 'event') {
    return '';
  }

  const event = typeof node.data?.event === 'string' ? node.data.event : '';
  if (event !== 'INCOMING') {
    return '';
  }

  return typeof node.data?.number === 'string' ? node.data.number.trim() : '';
}

export function stripStoredSipInstanceIds<T extends Node>(nodes: T[]): T[] {
  return nodes.map((node) => {
    if (node.type !== 'command' && node.type !== 'event') {
      return node;
    }

    if (!Object.prototype.hasOwnProperty.call(node.data ?? {}, 'sipInstanceId')) {
      return node;
    }

    const data = { ...(node.data as Record<string, unknown>) };
    delete data.sipInstanceId;

    return {
      ...node,
      data,
    };
  });
}

export function resolveInstanceAssignments(nodes: Node[], edges: Edge[]): InstanceAssignmentResult {
  const nodeById = new Map(nodes.map((node) => [node.id, node] as const));
  const outgoingEdges = new Map<string, string[]>();
  const dnToInstanceId = new Map<string, string>();

  nodes.forEach((node) => {
    if (node.type === 'sipInstance') {
      const dn = typeof node.data?.dn === 'string' ? node.data.dn.trim() : '';
      if (dn) {
        dnToInstanceId.set(dn, node.id);
      }
    }
  });

  edges.forEach((edge) => {
    const targets = outgoingEdges.get(edge.source) ?? [];
    targets.push(edge.target);
    outgoingEdges.set(edge.source, targets);
  });

  const assignedInstanceIds = new Map<string, string>();
  const conflicts = new Map<string, string[]>();
  const queue: Array<{ nodeId: string; instanceId: string }> = [];

  edges.forEach((edge) => {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    if (sourceNode?.type === 'sipInstance' && isCommandOrEvent(targetNode)) {
      queue.push({ nodeId: edge.target, instanceId: edge.source });
    }
  });

  nodes.forEach((node) => {
    const incomingNumber = getIncomingNumber(node);
    if (!incomingNumber) {
      return;
    }

    const instanceId = dnToInstanceId.get(incomingNumber);
    if (instanceId) {
      queue.push({ nodeId: node.id, instanceId });
    }
  });

  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentNode = nodeById.get(current.nodeId);
    if (!isCommandOrEvent(currentNode)) {
      continue;
    }

    const existing = assignedInstanceIds.get(current.nodeId);
    if (existing && existing !== current.instanceId) {
      const ids = Array.from(new Set([existing, current.instanceId]));
      conflicts.set(current.nodeId, ids);
      continue;
    }
    if (existing === current.instanceId) {
      continue;
    }

    assignedInstanceIds.set(current.nodeId, current.instanceId);

    const nextTargets = outgoingEdges.get(current.nodeId) ?? [];
    nextTargets.forEach((targetId) => {
      if (isCommandOrEvent(nodeById.get(targetId))) {
        queue.push({ nodeId: targetId, instanceId: current.instanceId });
      }
    });
  }

  return { assignedInstanceIds, conflicts };
}

export function getAssignedInstanceNode(nodeId: string, nodes: Node[], edges: Edge[]): Node | null {
  const { assignedInstanceIds } = resolveInstanceAssignments(nodes, edges);
  const instanceId = assignedInstanceIds.get(nodeId);
  if (!instanceId) {
    return null;
  }

  return nodes.find((node) => node.id === instanceId) ?? null;
}
