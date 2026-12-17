import type { Edge, Node } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { buildLanes, layoutLanes } from './lane-layout';
import { nextNodeAnchor } from './next-node';

function card(id: string, x = 0, y = 0, props: Partial<Node> = {}): Node {
  return { id, type: 'command', data: {}, position: { x, y }, ...props };
}

function link(source: string, target: string, branchType = 'success'): Edge {
  return { id: `${source}-${target}`, source, target, data: { branchType } };
}

describe('buildLanes', () => {
  it('identifies the initial active call direction independently of custom names and disabled steps', () => {
    const nodes = [
      card('caller', 0, 0, { type: 'trunk', data: { editorLane: 'North' } }),
      card('dial', 280, 0, { data: { command: 'MakeCall' } }),
      card('receiver', 0, 280, { type: 'phone', data: { editorLane: 'South' } }),
      card('skip', 270, 280, { data: { disabled: true, command: 'MakeCall' } }),
      card('receive', 540, 280, { type: 'event', data: { event: 'INCOMING' } }),
      card('template', 0, 560, { type: 'phonePool', data: { editorLane: 'Sales', template: true, poolRole: 'uas' } }),
    ];
    expect(buildLanes(nodes, [link('caller', 'dial'), link('receiver', 'skip'), link('skip', 'receive')])).toMatchObject([
      { label: 'North', role: 'uac' },
      { label: 'South', role: 'uas' },
      { label: 'Sales', role: 'uas' },
    ]);
  });

  it('distinguishes reusable behaviors by role and custom name without showing stale DNs', () => {
    const lanes = buildLanes([
      card('out', 0, 0, { type: 'phonePool', data: { poolRole: 'uac', template: true, label: 'Queue', startDn: '4000', endDn: '4009' } }),
      card('in', 0, 260, { type: 'phonePool', data: { poolRole: 'uas', template: true, label: 'UAS' } }),
    ], []);
    expect(lanes[0]).toMatchObject({ label: 'UAC · Queue', dn: '' });
    expect(lanes[1]).toMatchObject({ label: 'UAS', dn: '' });
  });

  it('encloses measured cards without changing template offsets or covering the next lane', () => {
    const nodes = [
      card('dial', 320, 0, { measured: { width: 340, height: 140 } }),
      card('caller', 0, 0, { type: 'phone', data: { dn: '103', editorLane: 'Reception' } }),
      card('peer', 0, 260, { type: 'trunk', data: { label: 'Remote desk' } }),
      card('answer', 320, 260),
    ];
    const [caller, peer] = buildLanes(nodes, [link('caller', 'dial'), link('peer', 'answer')]);
    expect(caller).toMatchObject({ id: 'caller', nodeIds: ['caller', 'dial'], label: 'Reception', dn: '103' });
    expect(peer).toMatchObject({ id: 'peer', nodeIds: ['peer', 'answer'], label: 'Remote desk' });
    expect(caller.bounds.x + caller.bounds.width).toBeGreaterThan(660);
    expect(caller.bounds.y + caller.bounds.height).toBeGreaterThan(140);
    expect(caller.bounds.y + caller.bounds.height).toBeLessThan(peer.bounds.y);
    expect(caller.rootBounds.x + caller.rootBounds.width).toBeLessThan(320);
    expect(nodes.map(node => node.position.y)).toEqual([0, 0, 260, 260]);
  });

  it('assigns every card once even with an orphan, a dangling link, a cycle and a shared target', () => {
    const nodes = [card('orphan'), card('a'), card('b'), card('start', 0, 0, { type: 'sipInstance' }),
      card('call'), card('other', 0, 260, { type: 'phonePool' })];
    const edges = [link('missing', 'orphan'), link('a', 'b'), link('b', 'a'),
      link('start', 'call'), link('other', 'call'), link('call', 'other')];
    const lanes = buildLanes(nodes, edges);
    expect(lanes.find(lane => lane.id === 'start')?.nodeIds).toEqual(['start', 'call']);
    expect(lanes.find(lane => lane.id === 'other')?.nodeIds).toEqual(['other']);
    expect(lanes.find(lane => lane.id === 'a')?.nodeIds).toEqual(['a', 'b']);
    expect(lanes.find(lane => lane.id === 'orphan')?.nodeIds).toEqual(['orphan']);
    expect(lanes.flatMap(lane => lane.nodeIds).sort()).toEqual(nodes.map(node => node.id).sort());
  });
});

describe('layoutLanes', () => {
  it('reserves the entire band of a fully pinned lane when arranging another role', () => {
    const nodes = [
      card('caller', 30, 40, { type: 'phonePool', data: { poolRole: 'uac', editorPinned: true } }),
      card('receiver', 30, 40, { type: 'phonePool', data: { poolRole: 'uas' } }),
    ];
    const aligned = layoutLanes(nodes, [], false);
    const [first, second] = buildLanes(aligned, []);
    expect(aligned[0]).toBe(nodes[0]);
    expect(second.bounds.y).toBeGreaterThan(first.bounds.y + first.bounds.height);
    expect(aligned[1].position.x).toBe(30);
  });

  it('places recovery above the caller when the next lane occupies the lower row', () => {
    const nodes = [
      card('caller', 0, 0, { type: 'phonePool', data: { poolRole: 'uac' } }),
      card('dial', 256, 0),
      card('receiver', 0, 228, { type: 'phonePool', data: { poolRole: 'uas' } }),
      card('receive', 256, 228), card('answer', 512, 228),
    ];
    const edges = [link('caller', 'dial'), link('receiver', 'receive'), link('receive', 'answer')];
    const lanes = buildLanes(nodes, edges);
    const anchor = nextNodeAnchor(nodes[1], undefined, lanes);
    const recover = card('cancel', anchor.x, anchor.y - 46);
    const [caller, receiver] = buildLanes([...nodes, recover], [...edges, link('dial', 'cancel', 'failure')]);
    expect(caller.bounds.y + caller.bounds.height).toBeLessThan(receiver.bounds.y);
    expect(recover.position.y + 92).toBeLessThan(nodes[1].position.y);
  });

  it('keeps a failure-only path on its own row even before a success action is configured', () => {
    const nodes = [card('run', 0, 0), card('recover', 0, 0), card('end', 0, 0)];
    const edges = [link('run', 'recover', 'failure'), link('recover', 'end')];
    const [run, recover, end] = layoutLanes(nodes, edges, false);
    expect(recover.position.y).toBeGreaterThan(run.position.y + 92);
    expect(end.position.y).toBe(recover.position.y);
  });

  it('keeps success straight and places a rejoin after the longest failure path', () => {
    const nodes = [card('phone', 45, 60, { type: 'phone' }), card('ok'), card('fail'),
      card('retry', 0, 0, { measured: { width: 390, height: 140 } }), card('end'), card('loose')];
    const edges = [link('phone', 'fail', 'failure'), link('phone', 'ok'), link('ok', 'end'),
      link('fail', 'retry'), link('retry', 'end')];
    const result = layoutLanes(nodes, edges, false);
    const [phone, ok, fail, retry, end, loose] = result.map(node => node.position);
    expect(ok.x).toBeGreaterThan(phone.x + 184);
    expect(ok.y).toBe(phone.y);
    expect(fail.x).toBe(ok.x);
    expect(fail.y).toBeGreaterThan(ok.y + 92);
    expect(retry.x).toBeGreaterThan(fail.x + 184);
    expect(end.x).toBeGreaterThan(retry.x + 390);
    expect(end.y).toBe(ok.y);
    expect(loose.y).toBeGreaterThan(retry.y + 140);
    expect(nodes[2].position).toEqual({ x: 0, y: 0 });
    expect(result[2].data).toBe(nodes[2].data);
    expect(layoutLanes(result, edges, false)).toBe(result);
  });

  it('routes the selection past a pinned card and two stationary obstructions', () => {
    const nodes = [card('start', 10, 25, { type: 'phone' }),
      card('pinned', 300, 25, { selected: true, data: { editorPinned: true } }),
      card('middle', 0, 0, { selected: true }), card('end', 0, 0, { selected: true }),
      card('blocker2', 800, 25), card('blocker1', 515, 25, { measured: { width: 280, height: 100 } })];
    const edges = [link('start', 'pinned'), link('pinned', 'middle'), link('middle', 'end')];
    const result = layoutLanes(nodes, edges, true);
    for (const index of [0, 1, 4, 5]) expect(result[index]).toBe(nodes[index]);
    expect(result[2].position.x).toBeGreaterThan(800 + 184);
    expect(result[3].position.x).toBeGreaterThan(result[2].position.x + 184);
    expect(layoutLanes(result, edges, true)).toBe(result);
  });

  it('keeps a pinned root fixed in a full layout and moves disconnected chains out of its way', () => {
    const nodes = [card('phone', 60, 40, { type: 'phone', data: { editorPinned: true } }),
      card('step'), card('x', 60, 40), card('y', 60, 40)];
    const edges = [link('phone', 'step'), link('x', 'y')];
    expect(layoutLanes(nodes, edges, true)).toBe(nodes);
    const result = layoutLanes(nodes, edges, false);
    expect(result[0]).toBe(nodes[0]);
    expect(result[1].position.y).toBe(40);
    expect(result[2].position.y).toBeGreaterThan(40 + 92);
    expect(result[3].position.y).toBe(result[2].position.y);
    expect(result[3].position.x).toBeGreaterThan(result[2].position.x + 184);
  });
});
