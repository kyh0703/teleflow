import type { Edge, Node, XYPosition } from '@xyflow/react';
import type { AppLocale } from '@/lib/i18n/types';
import {
  INSTANCE_COLORS, isPoolNodeType,
  type CommandNodeData, type EventNodeData, type PoolRole, type StartPoolNode,
} from '../types/scenario';
import { applyEventTimeoutDefault } from './event-defaults';
import { buildBranchEdge } from './flow-connection';
import { createFlowNodeID } from './flow-ids';

export function createPoolStarter(role: PoolRole, position: XYPosition | undefined, existing: readonly Node[], locale: AppLocale) {
  const origin = position ?? {
    x: existing[0]?.position.x ?? 0,
    y: existing.length ? existing.reduce((bottom, node) => Math.max(bottom,
      node.position.y + (node.measured?.height ?? node.height ?? 92)), -Infinity) + 136 : 0,
  };
  const poolCount = existing.reduce((count, node) => count + Number(isPoolNodeType(node.type)), 0);
  const pool: StartPoolNode = {
    id: createFlowNodeID(), type: 'phonePool', position: origin, selected: true,
    data: {
      label: role.toUpperCase(), poolRole: role, template: true,
      color: INSTANCE_COLORS[poolCount % INSTANCE_COLORS.length],
    },
  };
  const nodes: Node[] = [pool];
  const edges: Edge[] = [];
  function append(data: CommandNodeData | EventNodeData) {
    const id = createFlowNodeID();
    const type = data.command ? 'command' : 'event';
    const position = { x: origin.x + nodes.length * 256, y: origin.y };
    edges.push(buildBranchEdge({ source: nodes[nodes.length - 1].id, target: id }));
    nodes.push(applyEventTimeoutDefault({ id, type, position, data }));
  }
  if (role === 'uas') {
    append({ label: 'Incoming', event: 'Incoming', matchMode: 'any_caller' });
    append({ label: 'Answer', command: 'Answer', answerTrigger: 'immediate' });
    append({ label: 'PlayAudio', command: 'PlayAudio', builtinAudio: locale === 'ko' ? 'hello-ko' : 'hello-en', playbackMode: 'until_bye', measureRtp: true });
  } else {
    append({ label: 'MakeCall', command: 'MakeCall', timeout: 30000 });
    append({ label: 'Connected', event: 'Connected', timeout: 30000 });
    append({ label: 'PlayAudio', command: 'PlayAudio', builtinAudio: locale === 'ko' ? 'hello-ko' : 'hello-en', playbackMode: 'loop', timeout: 10000, measureRtp: true });
    append({ label: 'Release', command: 'Release' });
  }
  if (position && existing.length) {
    const right = nodes[nodes.length - 1].position.x + 184;
    const neighbors = existing.filter(node => node.position.x < right + 48 &&
      node.position.x + (node.measured?.width ?? node.width ?? 184) + 48 > position.x);
    neighbors.sort((a, b) => a.position.y - b.position.y);
    let top = position.y;
    for (const node of neighbors) {
      const bottom = node.position.y + (node.measured?.height ?? node.height ?? 92);
      if (node.position.y >= top + 92 + 84) break;
      if (bottom + 84 > top) top = bottom + 136;
    }
    if (top !== position.y) for (const node of nodes) node.position = { x: node.position.x, y: top };
  }
  return { nodes, edges };
}
