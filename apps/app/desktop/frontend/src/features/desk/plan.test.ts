import { expect, it } from 'vitest';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import {
  compose, composeRegistration, defaults, setupIssue, setupSchema, recordingTarget, withRecording,
} from './plan';

const profile = {
  id: 'lab',
  host: '127.0.0.1',
  port: '5060',
  transport: 'UDP',
  registerInterval: '300',
} as PbxInstanceSettings;

it.each(['sequential', 'random', 'roundRobin', 'pilot', 'csv', 'external'] as const)(
  'routes %s calls without creating an independent outbound receiver',
  (mode) => {
    const config = defaults('load');
    config.match = { mode, target: '700', pairs: [{ from: '4000', to: '5000' }] };
    const flow = compose(config, profile, false);
    const caller = flow.nodes.find((node) => node.id === 'caller')!.data;
    const receiver = flow.nodes.find((node) => node.id === 'receiver');
    expect(caller.dispatch).toMatchObject({ mode });
    expect(caller.startPaused).toBe(true);
    expect(flow.nodes.filter((node) => node.data.command === 'MakeCall')).toHaveLength(1);
    if (mode === 'external') {
      expect(receiver).toBeUndefined();
      expect(caller.dispatch).not.toHaveProperty('peerId');
    } else {
      expect(caller.dispatch).toHaveProperty('peerId', 'receiver');
      expect(receiver?.data).toMatchObject({ managedReceiver: true, register: true });
      expect(flow.nodes.find((node) => node.data.event === 'Incoming')?.data.matchMode).toBe('any_caller');
    }
    expect(caller.dispatch).toHaveProperty('cooldownMs', 5000);
    if (mode !== 'csv') expect(caller.dispatch).not.toHaveProperty('pairs');
    if (mode === 'external' || mode === 'pilot') expect(caller.dispatch).toHaveProperty('target', '700');
  },
);

it('sends queue traffic without reserving an agent or tying concurrency to agent count', () => {
  const config = defaults('load');
  config.match.target = '8000';
  config.receiver.endDn = '5001';
  expect(setupIssue(config, 'en')).toBeUndefined();
  const { nodes } = compose(config, profile, false);
  const sender = nodes.find(n => n.id === 'caller')!.data;
  const agent = nodes.find(n => n.id === 'receiver')!.data;
  expect(sender).toMatchObject({ poolRole: 'uac', dispatch: { mode: 'external', target: '8000', cooldownMs: 5000 } });
  expect(sender.dispatch).not.toHaveProperty('peerId');
  expect(agent).toMatchObject({ poolRole: 'uas', register: true });
  expect(agent).not.toHaveProperty('managedReceiver');
  expect(nodes.find(n => n.data.command === 'MakeCall')?.data.number).toBe('8000');
});

it('records one stereo leg per pair only on request without changing playback or RX monitoring', () => {
  const flow = compose(defaults('load'), profile, false);
  const target = recordingTarget(flow.nodes);
  expect(target).toBe('MakeCall');
  const capture = withRecording(flow, target);
  expect(capture.nodes.filter((n) => n.data.recordAudio).map((n) => n.data.command)).toEqual(['MakeCall']);
  expect(flow.nodes.some((n) => n.data.recordAudio)).toBe(false);
  const next = withRecording(capture, undefined);
  expect(next.nodes.some((n) => n.data.recordAudio)).toBe(false);
  expect(next.nodes.filter((n) => n.data.command === 'PlayAudio').map((n) => n.data.measureRtp)).toEqual([true, true]);
  expect(capture.nodes.some((n) => n.data.recordAudio)).toBe(true);
});

it('records incoming-only scenarios at Answer and never offers registration recording', () => {
  const { nodes } = compose(defaults('basic'), profile, false);
  expect(recordingTarget(nodes.filter((n) => n.data.command !== 'MakeCall'))).toBe('Answer');
  expect(recordingTarget(compose(defaults('register'), profile, false).nodes)).toBeUndefined();
});

it('does not register a range accidentally for a single test call', () => {
  const plan = defaults('basic');
  plan.caller.endDn = '4999';
  expect(setupIssue(plan, 'en')).toMatch(/one DN/);
});

it('listens without registering or dialing any caller even with an invalid unused load', () => {
  const config = defaults('load');
  config.match = { mode: 'listen', target: '' };
  config.caller.startDn = '';
  config.load.maxCall = 0;
  expect(setupIssue(config, 'en')).toBeUndefined();
  const { nodes } = compose(config, profile, false);
  expect(nodes.filter(n => n.type === 'phonePool').map(n => n.data.startDn)).toEqual(['5000']);
  expect(nodes.some(n => n.data.command === 'MakeCall')).toBe(false);
  expect(nodes.find(n => n.data.event === 'Incoming')?.data.matchMode).toBe('any_caller');
  expect(recordingTarget(nodes)).toBe('Answer');
});

it('holds all registrations and never places a call in a registration-only plan', () => {
  const plan = defaults('register');
  plan.hold = '7200';
  const { nodes } = compose(plan, profile, false);
  expect(nodes.map((n) => n.type)).toEqual(['phonePool', 'event']);
  expect(nodes[1].data).toMatchObject({ event: 'Timeout', timeout: 7200000 });
  expect(nodes[0].data).not.toHaveProperty('dispatch');
});

it.each([true, false])('applies the one desk REGISTER setting (%s) to every group that registers', (registerAuth) => {
  const paired = defaults('load');
  paired.match = { mode: 'sequential', target: '' };
  const listen = defaults('load');
  listen.match = { mode: 'listen', target: '' };
  for (const plan of [paired, listen, defaults('load'), defaults('basic'), defaults('register')]) {
    const pools = compose(plan, profile, registerAuth).nodes.filter((node) => node.type === 'phonePool');
    expect(pools.length).toBeGreaterThan(0);
    for (const pool of pools) {
      expect(pool.data).toMatchObject({ register: true, registerAuth });
      expect(pool.data).not.toHaveProperty('authPassword');
      expect(pool.data).not.toHaveProperty('dnAccounts');
    }
  }
});

it('stores a plan with DN ranges only and reads one saved with per-group auth flags', () => {
  const saved = setupSchema.parse(defaults('load'));
  expect(saved.caller).toEqual({ startDn: '4000', endDn: '4099' });
  expect(JSON.stringify(saved)).not.toMatch(/auth/i);
  const legacy = setupSchema.parse({ ...saved, requireCaller: true, requireReceiver: false });
  expect(legacy).toEqual(saved);
  expect(setupIssue(legacy, 'en')).toBeUndefined();
  expect(setupSchema.safeParse({ ...saved, caller: undefined }).success).toBe(false);
});

it('registers each DN block as its own pool that holds the registration and never dials', () => {
  const { nodes, edges } = composeRegistration(
    [
      { startDn: '1000', endDn: '1099' },
      { startDn: '0200', endDn: '0200' },
    ],
    { registerCps: '20', codec: 'both', hold: '1', registerAuth: true },
    profile,
  );
  const pools = nodes.filter((node) => node.type === 'phonePool');
  expect(pools.map((node) => [node.data.startDn, node.data.endDn])).toEqual([
    ['1000', '1099'],
    ['0200', '0200'],
  ]);
  expect(new Set(nodes.map((node) => node.id)).size).toBe(4);
  for (const pool of pools) {
    expect(pool.data).toMatchObject({
      pbxHost: '127.0.0.1', register: true, registerAuth: true, registerCps: 20, maxCall: 1,
    });
    expect(pool.data).not.toHaveProperty('dispatch');
    const next = edges.filter((edge) => edge.source === pool.id).map((edge) => nodes.find((node) => node.id === edge.target));
    expect(next.map((node) => [node?.type, node?.data.event, node?.data.timeout])).toEqual([['event', 'Timeout', 1000]]);
  }
  expect(nodes.some((node) => node.type === 'command')).toBe(false);
  expect(() =>
    composeRegistration([], { registerCps: '20', codec: 'both', hold: '1', registerAuth: true }, { ...profile, registrationPolicy: 'dual' }),
  ).toThrow();
});

it('lets a registration test go on after failures only when the limit is above one', () => {
  const group = { startDn: '1000', endDn: '1003' };
  const plan = { registerCps: '20', codec: 'both', hold: '1', registerAuth: true } as const;
  const [unset, one, three] = [undefined, 1, 3].map(
    (failureLimit) => composeRegistration([group], { ...plan, failureLimit }, profile).nodes[0].data,
  );
  expect(unset).not.toHaveProperty('registerFailureLimit');
  expect(one).not.toHaveProperty('registerFailureLimit');
  expect(three.registerFailureLimit).toBe(3);
});

it('blocks loads larger than the free DN budget and handles repeat stages', () => {
  const config = defaults('load');
  config.load.loadPlan = { repeat: true, stages: [{ cps: 2, seconds: 30, concurrent: 101 }] };
  expect(setupIssue(config, 'en')).toMatch(/DN/);
  config.load.loadPlan.stages![0].concurrent = 5;
  expect(setupIssue(config, 'en')).toBeUndefined();
});
