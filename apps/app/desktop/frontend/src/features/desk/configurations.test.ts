import { expect, it } from 'vitest';
import { createPoolStarter } from '@/features/scenario/builder/lib/pool-starter';
import { defaults } from './plan';
import type { RoleBinding } from './materialize';
import { decodeBook, decodeShare, encodeShare, packFlow, packQuick, summarizeGroups, type FlowSetup } from './configurations';

function source() {
  const flow = createPoolStarter('uac', undefined, [], 'en');
  return { id: 'source', name: 'Customer', flow };
}
function saved(registerAuth = true): FlowSetup {
  const s = source();
  const group: RoleBinding = { id: 'one', rootId: s.flow.nodes[0].id, scenarioId: s.id, label: 'Sales', profileId: 'pbx', target: '8000',
    registerCps: '5', startPaused: false, group: { startDn: '0001', endDn: '0030' },
    load: { cps: 5, concurrencyCall: 10, maxCall: 300, loadPlan: { durationSeconds: 90 } } };
  return packFlow('Lab', [group], [s], registerAuth);
}

it('restores a reusable test with its one REGISTER setting and without sending calls to an imported profile', () => {
  const local = saved();
  expect(local.registerAuth).toBe(true);
  expect(local.groups[0].group).toEqual({ startDn: '0001', endDn: '0030' });
  expect(local.groups[0]).not.toHaveProperty('requireAuth');
  const [next] = decodeBook(JSON.stringify([local]));
  expect(next).toEqual(local);
  const shared = decodeShare(encodeShare(local));
  if (shared.kind !== 'flow') throw Error('Expected reusable setup');
  expect(shared.registerAuth).toBe(true);
  expect(shared.groups[0]).toMatchObject({ profileId: '', startPaused: true, target: '8000', group: { startDn: '0001' } });
  expect(shared.sources[0].flow?.nodes.map(n => n.type)).toEqual(['phonePool', 'command', 'event', 'command', 'command']);
  expect(local.groups[0].profileId).toBe('pbx');
  expect(summarizeGroups(local.groups)).toMatchObject({ dns: 30, concurrency: 10, cps: 5, total: 300 });
});

it('includes occupied lines and excludes indefinite peer hangup from the time estimate', () => {
  const row = { group: { startDn: '4000', endDn: '4001' }, load: { cps: 1, concurrencyCall: 1, maxCall: 2 } };
  expect(summarizeGroups([{ ...row, holdSeconds: 10 }]).seconds).toBe(20);
  expect(summarizeGroups([{ ...row, holdSeconds: 10, load: { ...row.load, concurrencyCall: 2 } }]).seconds).toBe(11);
  expect(summarizeGroups([{ ...row, holdSeconds: null }]).seconds).toBeUndefined();
});

it('retains the original reference rather than embedding a sensitive step or a local file path', () => {
  const s = source();
  Object.assign(s.flow.nodes[1].data, { sipHeaders: [{ name: 'X-ID', value: 'private-header' }] });
  Object.assign(s.flow.nodes[3].data, { filePath: '/home/private-audio.wav' });
  const binding = saved().groups[0];
  const item = packFlow('Local', [{ ...binding, rootId: s.flow.nodes[0].id }], [s], false);
  expect(JSON.stringify(item)).not.toMatch(/private-header|private-audio/);
  expect(item.sources[0].flow).toBeUndefined();
  expect(item.sources[0].id).toBe('source');
  expect(item.registerAuth).toBe(false);
});

it('turns the REGISTER setting on for a reusable test saved with per-group flags when any group asked for auth', () => {
  const { registerAuth: _single, ...old } = saved(false);
  function legacy(...flags: boolean[]) {
    const groups = flags.map((requireAuth, index) => ({
      ...old.groups[0], id: `group-${index}`, requireAuth, group: { startDn: `1${index}00`, endDn: `1${index}09` },
    }));
    const [entry] = decodeBook(JSON.stringify([{ ...old, groups }]));
    if (entry.kind !== 'flow') throw Error('Expected reusable setup');
    return entry;
  }
  const mixed = legacy(false, true);
  expect(mixed.registerAuth).toBe(true);
  expect(mixed.groups.map((group) => [group.group.startDn, 'requireAuth' in group])).toEqual([['1000', false], ['1100', false]]);
  expect(legacy(false, false).registerAuth).toBe(false);
  expect(decodeBook(JSON.stringify([mixed]))).toEqual([mixed]);
});

it('turns the REGISTER setting on for a quick setup saved with per-group flags when either group asked for auth, and rejects corrupt or newer files', () => {
  const quick = packQuick('Nightly', defaults('load'), true);
  expect(quick).toMatchObject({ kind: 'quick', name: 'Nightly', registerAuth: true });
  expect(JSON.stringify(quick.plan)).not.toMatch(/auth/i);
  function legacy(requireCaller: boolean, requireReceiver: boolean) {
    return decodeBook(JSON.stringify([{ name: 'Nightly', plan: { ...quick.plan, requireCaller, requireReceiver } }]))[0];
  }
  expect(legacy(true, false)).toEqual(quick);
  expect(legacy(false, true)).toEqual(quick);
  expect(legacy(false, false)).toEqual({ ...quick, registerAuth: false });
  expect(decodeBook(JSON.stringify([quick]))).toEqual([quick]);
  const json = encodeShare(quick);
  expect(decodeShare(json)).toMatchObject({ kind: 'quick', registerAuth: true, plan: { profileId: '' } });
  expect(() => decodeShare('{')).toThrow();
  expect(() => decodeShare(JSON.stringify({ ...JSON.parse(json), version: 9 }))).toThrow();
});
