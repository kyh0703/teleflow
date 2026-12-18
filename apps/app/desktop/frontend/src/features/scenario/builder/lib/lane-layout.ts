import type { Edge, Node, NodePositionChange, Rect } from '@xyflow/react';
import { getPoolRole, isRoleTemplate, isStartSourceNodeType, type PoolRole } from '../types/scenario';
import { normalizeEventName } from './event-label';
import { isFailureEdge } from './flow-connection';
import { getInstanceDisplayName } from './instance-key';

export interface Lane {
  id: string;
  nodeIds: string[];
  role?: PoolRole;
  label: string;
  dn: string;
  color: string;
  bounds: Rect;
  rootBounds: Rect;
}

interface Member {
  node: Node;
  index: number;
  width: number;
  height: number;
  next: Member[];
  hasSuccess?: boolean;
  incoming: number;
  owner?: string;
  row: number;
  left?: number;
  centerY?: number;
}

function groupMembers(nodes: Node[], edges: Edge[]) {
  const byId = new Map<string, Member>();
  nodes.forEach((node, index) => {
    byId.set(node.id, {
      node,
      index,
      next: [],
      incoming: 0,
      row: 0,
      width: node.measured?.width ?? node.width ?? node.initialWidth ?? 184,
      height: node.measured?.height ?? node.height ?? node.initialHeight ?? 92,
    });
  });
  for (const failure of [false, true]) {
    for (const edge of edges) {
      if (isFailureEdge(edge) !== failure) continue;
      const from = byId.get(edge.source);
      const to = byId.get(edge.target);
      if (!from || !to || isStartSourceNodeType(to.node.type)) continue;
      if (!failure) from.hasSuccess = true;
      from.next.push(to);
      to.incoming++;
    }
  }

  const groups: Member[][] = [];
  function collect(root: Member) {
    if (root.owner !== undefined) return;
    const group: Member[] = [];
    const branches = [root];
    let row = 0;
    while (branches.length) {
      let current = branches.pop();
      if (current?.owner !== undefined) continue;
      while (current && current.owner === undefined) {
        current.owner = root.node.id;
        current.row = row;
        group.push(current);
        const firstBranch = current.hasSuccess ? 1 : 0;
        for (let i = current.next.length - 1; i >= firstBranch; i--) branches.push(current.next[i]);
        current = current.hasSuccess ? current.next[0] : undefined;
      }
      row++;
    }
    groups.push(group);
  }

  for (const item of byId.values()) if (isStartSourceNodeType(item.node.type)) collect(item);
  for (const item of byId.values()) if (!item.incoming) collect(item);
  for (const item of byId.values()) collect(item);
  return groups;
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function band(x: number, y: number, right: number, bottom: number): Rect {
  return { x: x - 24, y: y - 60, width: right - x + 48, height: bottom - y + 84 };
}

export function buildLanes(nodes: Node[], edges: Edge[]): Lane[] {
  return groupMembers(nodes, edges).map((group) => {
    const { node, width, height } = group[0];
    const { data, position } = node;
    let { x, y } = position;
    let right = x + width;
    let bottom = y + height;
    const rootBounds = band(x, y, right, bottom);
    const start = isStartSourceNodeType(node.type);
    let role = getPoolRole(node.type, data);
    const nodeIds = group.map((item) => {
      if (start && !role && item.row === 0 && !item.node.data.disabled) {
        if (item.node.type === 'command' && item.node.data.command === 'MakeCall') role = 'uac';
        if (item.node.type === 'event' && normalizeEventName(text(item.node.data.event)) === 'Incoming') role = 'uas';
      }
      const point = item.node.position;
      x = Math.min(x, point.x);
      y = Math.min(y, point.y);
      right = Math.max(right, point.x + item.width);
      bottom = Math.max(bottom, point.y + item.height);
      return item.node.id;
    });
    const template = isRoleTemplate(node.type, data);
    const label =
      text(data.editorLane) ||
      (!template && text(data.label)) ||
      (start ? getInstanceDisplayName(node) : text(data.command) || text(data.event));
    const range = text(data.startDn) && text(data.endDn) ? `${text(data.startDn)}–${text(data.endDn)}` : '';
    const dn = template ? '' : text(data.dn) || text(data.ani) || range;
    const color = text(data.color);
    return {
      id: node.id,
      nodeIds,
      role,
      label,
      dn,
      color: /^#[\da-f]{6}$/i.test(color) ? color : 'var(--primary)',
      bounds: group.length === 1 ? rootBounds : band(x, y, right, bottom),
      rootBounds,
    };
  });
}

function reserveSpace(occupied: Rect[], box: Rect) {
  const gap = 32;
  let index = 0;
  for (; index < occupied.length; index++) {
    const other = occupied[index];
    if (other.x >= box.x + box.width + gap) break;
    if (box.y + box.height + gap > other.y && box.y < other.y + other.height + gap) {
      box.x = Math.max(box.x, other.x + other.width + gap);
    }
  }
  while (index > 0 && occupied[index - 1].x > box.x) index--;
  occupied.splice(index, 0, box);
}

export function stackedNodeChanges(nodes: Node[], edges: Edge[]): NodePositionChange[] {
  const positions = new Map<string, string>();
  const stacked = new Set<string>();
  for (const node of nodes) {
    const key = `${node.position.x}:${node.position.y}`;
    const previous = positions.get(key);
    if (previous !== undefined) {
      stacked.add(previous);
      stacked.add(node.id);
    } else positions.set(key, node.id);
  }
  if (!stacked.size) return [];
  const next = arrange(nodes, edges, node => !node.data.editorPinned && stacked.has(node.id));
  const changes: NodePositionChange[] = [];
  next.forEach((node, index) => {
    if (node !== nodes[index]) changes.push({ id: node.id, type: 'position', position: node.position });
  });
  return changes;
}

export function layoutLanes(nodes: Node[], edges: Edge[], selectedOnly: boolean): Node[] {
  return arrange(nodes, edges, node => !node.data.editorPinned && (!selectedOnly || !!node.selected), selectedOnly);
}

function arrange(nodes: Node[], edges: Edge[], movable: (node: Node) => boolean, selectedOnly = false): Node[] {
  if (!nodes.some(movable)) return nodes;

  const groups = groupMembers(nodes, edges);
  const occupied: Rect[] = [];
  for (const group of groups) {
    for (const { node, width, height } of group) {
      if (!movable(node)) occupied.push({ ...node.position, width, height });
    }
  }
  occupied.sort((a, b) => a.x - b.x);

  let result = nodes;
  let originX: number | undefined;
  let nextTop: number | undefined;
  for (const group of groups) {
    if (selectedOnly && !group.some((item) => movable(item.node))) continue;
    const root = group[0];
    const rowHeight = group.reduce((height, item) => Math.max(height, item.height), 0);
    const centerY: number =
      nextTop !== undefined && movable(root.node) ? nextTop + rowHeight / 2 : root.node.position.y + root.height / 2;
    originX ??= root.node.position.x;
    let bottom = -Infinity;
    const ready = [root];
    let fallback = 0;
    for (let i = 0; i < group.length; i++) {
      if (i === ready.length) {
        while (group[fallback].incoming < 0) fallback++;
        ready.push(group[fallback]);
      }
      const item = ready[i];
      item.incoming = -1;
      const { node, width, height } = item;
      let { x, y } = node.position;
      if (movable(node)) {
        x = item.left ?? originX;
        y = (item.centerY ?? centerY + item.row * (rowHeight + 48)) - height / 2;
        if (occupied.length) {
          const box = { x, y, width, height };
          reserveSpace(occupied, box);
          x = box.x;
        }
        if (x !== node.position.x || y !== node.position.y) {
          if (result === nodes) result = nodes.slice();
          result[item.index] = { ...node, position: { x, y } };
        }
      }
      bottom = Math.max(bottom, y + height);
      for (const child of item.next) {
        if (child.owner !== root.node.id || child.incoming < 0) continue;
        child.left = Math.max(child.left ?? -Infinity, x + width + 72);
        if (child.row === item.row) child.centerY = y + height / 2;
        if (--child.incoming === 0) ready.push(child);
      }
    }
    nextTop = Math.max(nextTop ?? -Infinity, bottom + 136);
  }
  return result;
}
