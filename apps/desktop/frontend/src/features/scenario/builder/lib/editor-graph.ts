import type { Edge, Node } from '@xyflow/react';
import { buildFlowEdgeID, createFlowNodeID } from './flow-ids';
import { buildBranchEdge, isFailureEdge } from './flow-connection';
export { activeGraph } from './active-graph';

function width(node: Node) {
  return node.measured?.width ?? node.width ?? node.initialWidth ?? 184;
}

function height(node: Node) {
  return node.measured?.height ?? node.height ?? node.initialHeight ?? 92;
}

export function insertBetween(nodes: Node[], edges: Edge[], edge: Edge, step: Node) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const from = byId.get(edge.source)!;
  const to = byId.get(edge.target)!;
  const row = isFailureEdge(edge) ? to : from;
  const centerY = row.position.y + height(row) / 2;
  const gap = 72;
  const right = from.position.x + width(from);
  const midpoint = (right + to.position.x - width(step)) / 2;
  let x = Math.max(right + gap, midpoint);
  let y = centerY - height(step) / 2;
  let end = x + width(step);
  const shifted = new Map<string, number>();
  if (to.position.x < end + gap && to.position.x >= right) {
    const successors = new Map<string, string>();
    for (const link of edges) if (!isFailureEdge(link)) successors.set(link.source, link.target);
    let current: Node | undefined = to;
    while (current && current.position.x < end + gap && !current.data.editorPinned &&
      current.position.y + height(current) / 2 === centerY && !shifted.has(current.id)) {
      shifted.set(current.id, end + gap);
      end += gap + width(current);
      const child = successors.get(current.id);
      current = child ? byId.get(child) : undefined;
    }
  }
  const blocked = nodes.some(n => !shifted.has(n.id) && n.position.x + width(n) + 32 > x && n.position.x < end + 32 &&
    n.position.y + height(n) + 32 > y && n.position.y < y + height(step) + 32);
  if (blocked || to.position.x < right) {
    shifted.clear();
    x = midpoint;
    const obstacles = nodes.filter(n => n.position.x + width(n) + 32 > x && n.position.x < x + width(step) + 32);
    obstacles.sort((a, b) => a.position.y - b.position.y);
    for (const n of obstacles) {
      if (n.position.y >= y + height(step) + 32) break;
      y = Math.max(y, n.position.y + height(n) + 48);
    }
  }
  const next = nodes.map(n => {
    const left = shifted.get(n.id);
    if (left === undefined && !n.selected) return n;
    return { ...n, selected: false, position: left === undefined ? n.position : { x: left, y: n.position.y } };
  });
  next.push({ ...step, position: { x, y }, selected: true });
  const before = {
    ...edge,
    id: buildFlowEdgeID(edge.source, step.id),
    target: step.id,
    targetHandle: 'target',
    selected: false,
  };
  const after = buildBranchEdge({ source: step.id, target: edge.target, targetHandle: edge.targetHandle ?? 'target' });
  return {
    nodes: next,
    edges: edges.flatMap((e) => (e.id === edge.id ? [before, after] : [e.selected ? { ...e, selected: false } : e])),
  };
}

export function cloneSelection(nodes: Node[], edges: Edge[], dx: number, dy: number) {
  const ids = new Map(nodes.map((node) => [node.id, createFlowNodeID()]));
  const copies = nodes.map((node) => {
    const data = structuredClone(node.data);
    for (const key of ['loopbackPeerId', 'afterSignalNodeId']) {
      const id = data[key];
      if (typeof id === 'string' && ids.has(id)) data[key] = ids.get(id);
    }
    if (
      data.dispatch &&
      typeof data.dispatch === 'object' &&
      'peerId' in data.dispatch &&
      typeof data.dispatch.peerId === 'string'
    ) {
      data.dispatch.peerId = ids.get(data.dispatch.peerId) ?? data.dispatch.peerId;
    }
    const copy: Node = {
      ...node,
      id: ids.get(node.id)!,
      data,
      selected: true,
      position: { x: node.position.x + dx, y: node.position.y + dy },
    };
    delete copy.measured;
    delete copy.width;
    delete copy.height;
    delete copy.dragging;
    delete copy.resizing;
    return copy;
  });
  const links: Edge[] = [];
  for (const edge of edges) {
    const source = ids.get(edge.source),
      target = ids.get(edge.target);
    if (source && target)
      links.push({
        ...edge,
        id: buildFlowEdgeID(source, target),
        source,
        target,
        selected: true,
        data: structuredClone(edge.data),
      });
  }
  return { nodes: copies, edges: links };
}

export function duplicateGraph(nodes: Node[], edges: Edge[], node: Node) {
  const selected = node.selected ? nodes.filter((n) => n.selected) : [node];
  const y = Math.min(...selected.map((n) => n.position.y));
  const right = Math.max(...selected.map((n) => n.position.x)) + 208;
  const left = Math.min(...selected.map((n) => n.position.x)) - 208;
  const bottom = nodes.reduce(
    (max, n) => (n.position.x >= left && n.position.x <= right ? Math.max(max, n.position.y) : max),
    y,
  );
  return cloneSelection(selected, edges, 0, bottom - y + 212);
}
