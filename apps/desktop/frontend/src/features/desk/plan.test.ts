import { expect, it } from 'vitest';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { compose, defaults, loadSetup, publicSetup, setupIssue, recordingTarget, withRecording } from './plan';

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
    const flow = compose(config, profile);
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
  const { nodes } = compose(config, profile);
  const sender = nodes.find(n => n.id === 'caller')!.data;
  const agent = nodes.find(n => n.id === 'receiver')!.data;
  expect(sender).toMatchObject({ poolRole: 'uac', dispatch: { mode: 'external', target: '8000', cooldownMs: 5000 } });
  expect(sender.dispatch).not.toHaveProperty('peerId');
  expect(agent).toMatchObject({ poolRole: 'uas', register: true });
  expect(agent).not.toHaveProperty('managedReceiver');
  expect(nodes.find(n => n.data.command === 'MakeCall')?.data.number).toBe('8000');
});

it('records one stereo leg per pair only on request without changing playback or RX monitoring', () => {
  const flow = compose(defaults('load'), profile);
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
  const { nodes } = compose(defaults('basic'), profile);
  expect(recordingTarget(nodes.filter((n) => n.data.command !== 'MakeCall'))).toBe('Answer');
  expect(recordingTarget(compose(defaults('register'), profile).nodes)).toBeUndefined();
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
  config.requireCaller = true;
  config.load.maxCall = 0;
  expect(setupIssue(config, 'en')).toBeUndefined();
  const { nodes } = compose(config, profile);
  expect(nodes.filter(n => n.type === 'phonePool').map(n => n.data.startDn)).toEqual(['5000']);
  expect(nodes.some(n => n.data.command === 'MakeCall')).toBe(false);
  expect(nodes.find(n => n.data.event === 'Incoming')?.data.matchMode).toBe('any_caller');
  expect(recordingTarget(nodes)).toBe('Answer');
});

it('holds all registrations and never places a call in a registration-only plan', () => {
  const plan = defaults('register');
  plan.hold = '7200';
  const { nodes } = compose(plan, profile);
  expect(nodes.map((n) => n.type)).toEqual(['phonePool', 'event']);
  expect(nodes[1].data).toMatchObject({ event: 'Timeout', timeout: 7200000 });
  expect(nodes[0].data).not.toHaveProperty('dispatch');
});

it('does not save group credentials, including account rows, and requires re-entry before reuse', () => {
  const plan = defaults('load');
  plan.caller.dnAccounts = [{ dn: '4000', authId: 'sensitive-id', password: 'private' }];
  plan.receiver.authPassword = 'shared-secret';
  const json = JSON.stringify(publicSetup(plan));
  expect(json).not.toMatch(/private|shared-secret|sensitive-id/);
  const restored = loadSetup(JSON.parse(json));
  expect(restored?.caller.startDn).toBe('4000');
  expect(setupIssue(restored!, 'en')).toMatch(/credentials/i);
});

it('blocks loads larger than the free DN budget and handles repeat stages', () => {
  const config = defaults('load');
  config.load.loadPlan = { repeat: true, stages: [{ cps: 2, seconds: 30, concurrent: 101 }] };
  expect(setupIssue(config, 'en')).toMatch(/DN/);
  config.load.loadPlan.stages![0].concurrent = 5;
  expect(setupIssue(config, 'en')).toBeUndefined();
});
