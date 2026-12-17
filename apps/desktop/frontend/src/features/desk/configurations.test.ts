import { expect, it } from 'vitest';
import { createPoolStarter } from '@/features/scenario/builder/lib/pool-starter';
import { defaults } from './plan';
import type { RoleBinding } from './materialize';
import { decodeBook, decodeShare, encodeShare, packFlow, packQuick, summarizeGroups, type FlowSetup } from './configurations';

function source() {
  const flow = createPoolStarter('uac', undefined, [], 'en');
  return { id: 'source', name: 'Customer', flow };
}
function saved(): FlowSetup {
  const s = source();
  const group: RoleBinding = { id: 'one', rootId: s.flow.nodes[0].id, scenarioId: s.id, label: 'Sales', profileId: 'pbx', target: '8000',
    registerCps: '5', startPaused: false, group: { startDn: '0001', endDn: '0030', authPassword: 'private-password' },
    load: { cps: 5, concurrencyCall: 10, maxCall: 300, loadPlan: { durationSeconds: 90 } } };
  return packFlow('Lab', [group], [s]);
}

it('restores a reusable test without copying credentials or sending calls to an imported profile', () => {
  const local = saved();
  const json = JSON.stringify([local]);
  expect(json).not.toContain('private-password');
  const [next] = decodeBook(json);
  expect(next).toEqual(local);
  const shared = decodeShare(encodeShare(local));
  if (shared.kind !== 'flow') throw Error('Expected reusable setup');
  expect(shared.groups[0]).toMatchObject({ profileId: '', requireAuth: true, startPaused: true, target: '8000', group: { startDn: '0001' } });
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
  const item = packFlow('Local', [{ ...binding, rootId: s.flow.nodes[0].id, group: { ...binding.group, authPassword: '' } }], [s]);
  expect(JSON.stringify(item)).not.toMatch(/private-header|private-audio/);
  expect(item.sources[0].flow).toBeUndefined();
  expect(item.sources[0].id).toBe('source');
});

it('keeps legacy quick setups, omits account rows and rejects corrupt or newer files', () => {
  const old = defaults('load');
  old.caller.dnAccounts = [{ dn: '4000', authId: 'alice', password: 'private-row' }];
  const quick = packQuick('Nightly', old);
  const [loaded] = decodeBook(JSON.stringify([{ name: quick.name, plan: quick.plan }]));
  expect(loaded).toEqual(quick);
  const json = encodeShare(quick);
  expect(json).not.toMatch(/private-row|alice/);
  expect(decodeShare(json)).toMatchObject({ kind: 'quick', plan: { profileId: '', requireCaller: true } });
  expect(() => decodeShare('{')).toThrow();
  expect(() => decodeShare(JSON.stringify({ ...JSON.parse(json), version: 9 }))).toThrow();
});
