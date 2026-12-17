import type { Edge, Node } from '@xyflow/react';
import { getPoolRole, isRoleTemplate, isStartSourceNodeType } from '../types/scenario';
import { getCanonicalCommandName } from './command-number';
import { normalizeEventName } from './event-label';
import type { PoolRoleCopy } from './pool-role-messages';
import { hasTemplateRuntimeFields } from './role-template';
import type { ValidationError } from './validation';

export function poolRoleIssue({ type, data }: Node, copy: PoolRoleCopy) {
  const role = getPoolRole(type, data);
  if ((data.poolRole !== undefined && !role) ||
    (data.template !== undefined && (typeof data.template !== 'boolean' || !role))) return copy.invalidRole;
  if (isRoleTemplate(type, data)) return hasTemplateRuntimeFields(data) ? copy.templateRuntime : undefined;
  const sender = type === 'phonePool' && data.dispatch != null && typeof data.dispatch === 'object';
  if (data.startPaused !== undefined && ((!role && !sender) || typeof data.startPaused !== 'boolean')) return copy.invalidStart;
  if (!role) return;
  if (data.register !== undefined && data.register !== true) return copy.registration;
  if (data.managedReceiver || (role === 'uas' && data.dispatch !== undefined)) return copy.pairing;
  if (role === 'uas' && (data.loadPlan !== undefined || data.valuesCsv || data.valuesEachRowOnce)) return copy.inboundLoad;
}

function step(node: Node) {
  if (node.type === 'event') return normalizeEventName(String(node.data.event));
  if (node.type === 'command') return getCanonicalCommandName(String(node.data.command));
}

function failure(edge: Edge) {
  return edge.sourceHandle === 'failure' || edge.data?.branchType === 'failure';
}

export function validatePoolChains(nodes: Node[], edges: Edge[], copy: PoolRoleCopy, errors: ValidationError[]) {
  if (!nodes.some(node => getPoolRole(node.type, node.data))) return;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const links = new Map<string, Edge[]>();
  const starts = new Map<string, Node>();
  const hasTemplates = nodes.some(node => isRoleTemplate(node.type, node.data));
  const seen = new Set<string>();
  const issue = (nodeId: string, message: string) => errors.push({ type: 'required-field', nodeId, message });
  for (const edge of edges) {
    const outgoing = links.get(edge.source);
    if (outgoing) outgoing.push(edge);
    else links.set(edge.source, [edge]);
  }
  for (const pool of nodes) {
    if (!isStartSourceNodeType(pool.type)) continue;
    const template = isRoleTemplate(pool.type, pool.data);
    if (hasTemplates && !template) issue(pool.id, copy.mixedTemplates);
    const role = getPoolRole(pool.type, pool.data);
    if (!role) continue;
    const outgoing = links.get(pool.id);
    const first = outgoing?.length === 1 && !failure(outgoing[0]) ? byId.get(outgoing[0].target) : undefined;
    if (!first || (role === 'uas' ? first.type !== 'event' || step(first) !== 'Incoming'
      : first.type !== 'command' || step(first) !== 'MakeCall')) {
      issue(pool.id, role === 'uas' ? copy.uasFirst : copy.uacFirst);
      continue;
    }
    const { dispatch, valuesCsv, valuesEachRowOnce } = pool.data;
    if (!template && role === 'uac' && dispatch !== undefined && (
      valuesCsv || valuesEachRowOnce || !dispatch || typeof dispatch !== 'object' || Object.keys(dispatch).length !== 3 ||
      !('mode' in dispatch) || dispatch.mode !== 'external' ||
      !('target' in dispatch) || typeof dispatch.target !== 'string' || !/^\+?[0-9*#]+$/.test(dispatch.target) ||
      dispatch.target !== String(first.data.number).trim() ||
      !('cooldownMs' in dispatch) || typeof dispatch.cooldownMs !== 'number' || !Number.isInteger(dispatch.cooldownMs) ||
      dispatch.cooldownMs < 0 || dispatch.cooldownMs > 86400000
    )) issue(pool.id, copy.external);
    starts.set(first.id, pool);
    const pending = [{ node: first, primary: true }];
    while (pending.length) {
      const { node, primary } = pending.pop()!;
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      const action = step(node);
      if (action === 'MuteTransfer' || (node !== first && (action === 'Incoming' || action === 'MakeCall'))) {
        issue(node.id, copy.singleCall);
      }
      let next = false;
      for (const edge of links.get(node.id) ?? []) {
        const target = byId.get(edge.target);
        const success = !failure(edge);
        if (!target || isStartSourceNodeType(target.type) || (next && success)) {
          issue(node.id, copy.singleCall);
          continue;
        }
        if (success) next = true;
        pending.push({ node: target, primary: primary && success });
      }
      if (!primary || next) continue;
      if (role === 'uac') {
        if (node === first) issue(node.id, copy.uacEnd);
      } else if (action !== 'Release' && action !== 'Disconnected' && action !== 'Reject' && action !== 'BlindTransfer' &&
        !(action === 'PlayAudio' && node.data.playbackMode === 'until_bye')) {
        issue(node.id, copy.uasEnd);
      }
    }
  }
  return starts;
}
