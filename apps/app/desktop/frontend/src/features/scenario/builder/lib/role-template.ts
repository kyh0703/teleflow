import type { Edge, Node } from '@xyflow/react';
import { isRoleTemplate } from '../types/scenario';
import { activeGraph } from './active-graph';

const templateFields: Record<string, true> = {
  poolRole: true, template: true, label: true, color: true, codecs: true,
  editorLane: true, editorNote: true, editorPinned: true, disabled: true,
};
const dialFields = ['number', 'targetUri', 'targetHost', 'targetUser', 'sourceDn'];

export function hasTemplateRuntimeFields(data: Node['data']) {
  for (const key in data) if (!Object.hasOwn(templateFields, key)) return true;
  return false;
}

export function templateRoot<T extends Node>(node: T): T {
  if (!hasTemplateRuntimeFields(node.data)) return node;
  const data: Node['data'] = {};
  for (const key in templateFields) if (Object.hasOwn(node.data, key)) data[key] = node.data[key];
  return { ...node, data };
}

export function hasDialFields(data: Node['data']) {
  return dialFields.some(key => Object.hasOwn(data, key));
}

export function isTemplateMakeCall(nodeId: string, nodes: Node[], edges: Edge[]): boolean {
  const step = nodes.find(node => node.id === nodeId);
  if (step?.type !== 'command' || step.data.command !== 'MakeCall') return false;
  const link = activeGraph(nodes, edges).edges.find(edge => edge.target === nodeId);
  return !!link && link.sourceHandle !== 'failure' && link.data?.branchType !== 'failure' &&
    nodes.some(node => node.id === link.source && node.data.poolRole === 'uac' && isRoleTemplate(node.type, node.data));
}

export function normalizeRoleTemplates(nodes: Node[], edges: Edge[]) {
  if (!nodes.some(node => isRoleTemplate(node.type, node.data))) return nodes;
  let result = nodes;
  for (const [index, node] of nodes.entries()) {
    let next = node;
    if (isRoleTemplate(node.type, node.data)) {
      next = templateRoot(node);
    } else if (node.type === 'command' && node.data.command === 'MakeCall' && hasDialFields(node.data) &&
      isTemplateMakeCall(node.id, nodes, edges)) {
      const data = { ...node.data };
      for (const key of dialFields) delete data[key];
      next = { ...node, data };
    }
    if (next === node) continue;
    if (result === nodes) result = nodes.slice();
    result[index] = next;
  }
  return result;
}
