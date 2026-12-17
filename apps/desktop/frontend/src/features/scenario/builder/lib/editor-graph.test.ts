import { expect, it } from 'vitest';
import { activeGraph, insertBetween, duplicateGraph } from './editor-graph';
import type { Node, Edge } from '@xyflow/react';
const node = (id: string, x: number): Node => ({
  id,
  type: 'command',
  position: { x, y: 20 },
  data: { command: 'Release' },
});
const branch: Edge = {
  id: 'a-b',
  source: 'a',
  target: 'b',
  sourceHandle: 'failure',
  data: { branchType: 'failure', condition: '486' },
};
it('inserts an action without losing a failure condition or moving a pinned endpoint', () => {
  const a = node('a', 0),
    b = node('b', 260);
  b.data.editorPinned = true;
  const result = insertBetween([a, b], [branch], branch, node('x', 0));
  expect(result.edges).toMatchObject([
    { source: 'a', target: 'x', sourceHandle: 'failure', data: { condition: '486' } },
    { source: 'x', target: 'b', data: { branchType: 'success' } },
  ]);
  expect(result.nodes.find((n) => n.id === 'b')?.position).toEqual(b.position);
  expect(result.nodes.find((n) => n.id === 'x')?.position.y).not.toEqual(20);
});
it('opens space on the measured recovery row without shifting the main route or a manually spaced tail', () => {
  const a = node('a', 0);
  a.measured = { width: 340, height: 92 };
  const b = node('b', 420);
  b.position.y = 200;
  const success = node('ok', 420);
  const far = node('far', 1400);
  far.position.y = 200;
  const result = insertBetween([a, b, success, far], [
    branch, { id: 'a-ok', source: 'a', target: 'ok' }, { id: 'b-far', source: 'b', target: 'far' },
  ], branch, node('x', 0));
  const added = result.nodes.find(n => n.id === 'x')!;
  expect(added.position.x).toBeGreaterThan(340);
  expect(added.position.y).toBe(200);
  expect(result.nodes[1].position.x).toBeGreaterThan(added.position.x + 184);
  expect(result.nodes[2]).toBe(success);
  expect(result.nodes[3]).toBe(far);
});

it('does not shift an affected endpoint into a stationary neighbor when inserting', () => {
  const a = node('a', 0), b = node('b', 256), neighbor = node('other', 512);
  const edge = { id: 'a-b', source: 'a', target: 'b' };
  const result = insertBetween([a, b, neighbor], [edge], edge, node('new', 0));
  expect(result.nodes[2]).toBe(neighbor);
  for (const n of [result.nodes[1], result.nodes[3]]) {
    expect(Math.abs(n.position.x - 512) >= 184 || Math.abs(n.position.y - 20) >= 92).toBe(true);
  }
});

it('bypasses adjacent disabled steps, keeping the original failure edge', () => {
  const nodes = ['a', 'b', 'c', 'd'].map((id, i) => node(id, i * 260));
  nodes[1].data.disabled = nodes[2].data.disabled = true;
  const edges = [branch, { id: 'b-c', source: 'b', target: 'c' }, { id: 'c-d', source: 'c', target: 'd' }];
  const active = activeGraph(nodes, edges);
  expect(active.nodes.map((n) => n.id)).toEqual(['a', 'd']);
  expect(active.edges).toMatchObject([{ source: 'a', target: 'd', sourceHandle: 'failure' }]);
  expect(edges[0].target).toBe('b');
  expect(activeGraph(nodes, [...edges, { id: 'extra', source: 'b', target: 'd' }]).invalid).toBe('b');
});
it('rewires internal peer and signal references on duplication', () => {
  const a = node('a', 0),
    b = node('b', 250);
  a.data.loopbackPeerId = 'b';
  b.data.afterSignalNodeId = 'a';
  const copy = duplicateGraph([a, b], [branch], a);
  expect(copy.nodes).toHaveLength(1);
  a.selected = b.selected = true;
  const group = duplicateGraph([a, b], [branch], a);
  expect(group.nodes[0].data.loopbackPeerId).toBe(group.nodes[1].id);
  expect(group.nodes[1].data.afterSignalNodeId).toBe(group.nodes[0].id);
  expect(group.edges[0].source).toBe(group.nodes[0].id);
  expect(group.edges[0].data?.condition).toBe('486');
});
