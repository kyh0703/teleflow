import type { Edge, Node } from '@xyflow/react';
import { z } from 'zod';
import type { AppLocale } from '@/lib/i18n/types';
import { pbxProfileFields } from '@/features/scenario/builder/lib/pbx-snapshot';
import { isPoolLoadPlan, poolPerformanceIssue } from '@/features/scenario/builder/lib/pool-load-plan';
import { isSingleRegistration } from '@/features/settings/pbx-redundancy';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { BuiltinAudio, PoolLoadPlan, StartPoolNodeData } from '@/features/scenario/builder/types/scenario';
import { groupSize, type Group, type Match } from './group-input';

export type GroupMode = 'basic' | 'load' | 'stress' | 'register';
type Load = Pick<StartPoolNodeData, 'cps' | 'concurrencyCall' | 'maxCall' | 'loadPlan' | 'continueOnCallFailure'>;
export type Setup = {
  mode: GroupMode;
  caller: Group;
  receiver: Group;
  match: Match;
  profileId: string;
  hold: string;
  cooldown: string;
  registerCps: string;
  load: Load;
  codec: 'PCMU' | 'PCMA' | 'both';
  audio: BuiltinAudio | 'silent';
  measure: boolean;
};
type Flow = { nodes: Node[]; edges: Edge[] };
type PoolPlan = Pick<Setup, 'registerCps' | 'codec'>;

export function defaults(mode: GroupMode, registerAuth = false): Setup {
  const single = mode === 'basic';
  const load: Load = single
    ? { cps: 1, concurrencyCall: 1, maxCall: 1 }
    : {
        cps: 5,
        concurrencyCall: 50,
        maxCall: 1000,
        continueOnCallFailure: true,
        loadPlan:
          mode === 'stress'
            ? {
                stages: [5, 10, 20].map((cps, i) => ({ seconds: 30, cps, concurrent: [25, 50, 100][i] })),
                maxFailures: 5,
              }
            : { durationSeconds: 600 },
      };
  if (mode === 'stress') load.concurrencyCall = 25;
  return {
    mode,
    load,
    profileId: '',
    registerCps: single ? '1' : '20',
    caller: { startDn: '4000', endDn: single ? '4000' : '4099', registerAuth },
    receiver: { startDn: '5000', endDn: single ? '5000' : '5099', registerAuth },
    match: { mode: single ? 'sequential' : 'queue', target: '' },
    hold: mode === 'register' ? '300' : '10',
    cooldown: single ? '0' : '5',
    codec: 'both',
    audio: 'hello-ko',
    measure: true,
  };
}

const publicGroup = z.object({ startDn: z.string(), endDn: z.string() });
const positive = z.union([z.string(), z.number()]);
const stored = z.object({
  mode: z.enum(['basic', 'load', 'stress', 'register']),
  profileId: z.string(),
  caller: publicGroup,
  receiver: publicGroup,
  requireCaller: z.boolean(),
  requireReceiver: z.boolean(),
  match: z.object({
    mode: z.enum(['sequential', 'random', 'roundRobin', 'pilot', 'queue', 'csv', 'external', 'listen']),
    target: z.string(),
    pairs: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
  }),
  hold: z.string(),
  cooldown: z.string(),
  registerCps: z.string(),
  codec: z.enum(['both', 'PCMU', 'PCMA']),
  audio: z.enum(['silent', 'hello-ko', 'hello-en', 'count-ko']),
  measure: z.boolean(),
  load: z.object({
    cps: positive,
    concurrencyCall: positive,
    maxCall: positive,
    continueOnCallFailure: z.boolean().optional(),
    loadPlan: z.custom<PoolLoadPlan>(isPoolLoadPlan).optional(),
  }),
});
export function publicSetup(input: Setup) {
  return stored.parse({
    ...input,
    requireCaller: input.caller.registerAuth,
    requireReceiver: input.receiver.registerAuth,
  });
}
export function loadSetup(value: unknown): Setup | undefined {
  const { data } = stored.safeParse(value);
  if (!data) return;
  const { requireCaller, requireReceiver, caller, receiver, ...setup } = data;
  return {
    ...setup,
    caller: { ...caller, registerAuth: requireCaller },
    receiver: { ...receiver, registerAuth: requireReceiver },
  };
}
export const usesPeer = (plan: Setup) => plan.mode !== 'register' && plan.match.mode !== 'external';
const integer = (value: string, min: number, max: number) =>
  /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
export function setupIssue(plan: Setup, locale: AppLocale) {
  const ko = locale === 'ko';
  if (!integer(plan.registerCps, 1, 1000)) return ko ? '등록 속도는 초당 1~1,000건입니다.' : 'Use 1–1,000 registrations/s.';
  if (plan.mode !== 'register' && plan.match.mode === 'listen') return;
  const max = plan.mode === 'register' ? 259200 : 86400;
  if (!integer(plan.hold, 1, max)) return ko ? `유지 시간은 1~${max}초입니다.` : `Hold duration must be 1–${max} seconds.`;
  if (plan.mode === 'register') return;
  if (
    plan.mode === 'basic' &&
    (groupSize(plan.caller) !== 1 || (usesPeer(plan) && groupSize(plan.receiver) !== 1) || Number(plan.load.maxCall) !== 1)
  ) {
    return ko
      ? '기본 통화는 그룹마다 DN 한 개를 지정하세요. 여러 대는 동시 통화에서 시험하세요.'
      : 'Use one DN per group for a single call, or select Concurrent calls.';
  }
  if (!integer(plan.cooldown, 0, 86400))
    return ko ? '재발신 대기는 0~86,400초입니다.' : 'Retry delay must be 0–86,400 seconds.';
  const invalid = poolPerformanceIssue(plan.load, locale);
  if (invalid) return invalid;
  const capacity = Math.min(groupSize(plan.caller), usesPeer(plan) && plan.match.mode !== 'queue' ? groupSize(plan.receiver) : Infinity);
  if (Number(plan.load.concurrencyCall) > capacity || plan.load.loadPlan?.stages?.some((s) => s.concurrent > capacity)) {
    return ko
      ? `단말당 한 통만 가능합니다. 동시 통화를 ${capacity} 이하로 줄이세요.`
      : `One call per DN. Lower concurrency to ${capacity} or less.`;
  }
}

export function recordingTarget(nodes: Node[]) {
  if (nodes.some((n) => n.type === 'command' && n.data.command === 'MakeCall')) return 'MakeCall';
  if (nodes.some((n) => n.type === 'command' && n.data.command === 'Answer')) return 'Answer';
}

export function withRecording(flow: { nodes: Node[]; edges: Edge[] }, target: ReturnType<typeof recordingTarget>) {
  if (!target && !flow.nodes.some((n) => n.data.recordAudio === true)) return flow;
  return {
    ...flow,
    nodes: flow.nodes.map((node) => {
      const enable = !!target && node.type === 'command' && node.data.command === target;
      if (enable === (node.data.recordAudio === true)) return node;
      return { ...node, data: { ...node.data, recordAudio: enable } };
    }),
  };
}

function poolBuilder({ nodes, edges }: Flow, plan: PoolPlan, profile: PbxInstanceSettings) {
  if (!isSingleRegistration(profile.registrationPolicy)) throw new Error('Phone pools require a single registrar');
  const pbx = pbxProfileFields(profile, {});
  return function addGroup(id: string, group: Group, x: number, settings: Record<string, unknown>) {
    const data = {
      ...pbx,
      label: `${group.startDn}–${group.endDn}`,
      startDn: group.startDn,
      endDn: group.endDn,
      register: true,
      registerCps: Number(plan.registerCps),
      registerAuth: group.registerAuth,
      codecs: plan.codec === 'both' ? ['PCMU', 'PCMA'] : [plan.codec],
      cps: 1,
      concurrencyCall: 1,
      maxCall: 1,
      ...settings,
    };
    nodes.push({ id, type: 'phonePool', data, position: { x, y: 0 } });
    let source = id;
    let y = 200;
    return (key: string, step: Record<string, unknown>) => {
      const next = `${id}-${key}`;
      nodes.push({
        id: next,
        type: step.command ? 'command' : 'event',
        data: { ...step, label: step.command ?? step.event },
        position: { x, y },
      });
      edges.push({ id: `${source}-${next}`, source, target: next });
      source = next;
      y += 170;
    };
  };
}

export function composeRegistration(
  groups: readonly Group[], plan: PoolPlan & Pick<Setup, 'hold'>, profile: PbxInstanceSettings,
): Flow {
  const flow: Flow = { nodes: [], edges: [] };
  const addGroup = poolBuilder(flow, plan, profile);
  const timeout = Number(plan.hold) * 1000;
  groups.forEach((group, index) => {
    addGroup(index ? `caller-${index + 1}` : 'caller', group, index * 430, {})('hold', { event: 'Timeout', timeout });
  });
  return flow;
}

export function compose(plan: Setup, profile: PbxInstanceSettings): Flow {
  if (plan.mode === 'register') return composeRegistration([plan.caller], plan, profile);
  const flow: Flow = { nodes: [], edges: [] };
  const addGroup = poolBuilder(flow, plan, profile);
  const peer = usesPeer(plan);
  const { mode, target, pairs } = plan.match;
  const voice = plan.audio !== 'silent';
  const measureRtp = plan.measure;
  const independent = mode === 'queue' || mode === 'listen';
  const dispatch = {
    mode: independent ? 'external' : mode,
    cooldownMs: Number(plan.cooldown) * 1000,
    ...(peer && !independent && { peerId: 'receiver' }),
    ...((independent || mode === 'pilot' || mode === 'external') && { target: target.trim() }),
    ...(mode === 'csv' && { pairs }),
  };
  function addReceiver() {
    const receive = addGroup('receiver', plan.receiver, 430, independent ? { poolRole: 'uas' } : { managedReceiver: true });
    receive('incoming', { event: 'Incoming', matchMode: 'any_caller' });
    receive('answer', { command: 'Answer', answerTrigger: 'immediate', warnRtp: measureRtp });
    receive(
      'hold',
      voice
        ? { command: 'PlayAudio', builtinAudio: plan.audio, playbackMode: 'until_bye', measureRtp }
        : { event: 'Disconnected', waitForPeerHangup: true, measureRtp },
    );
  }
  if (mode === 'listen') {
    addReceiver();
    return flow;
  }
  const caller = addGroup('caller', plan.caller, 0, {
    ...plan.load,
    startPaused: true,
    ...((independent || mode === 'external') && { poolRole: 'uac' }),
    cps: Number(plan.load.cps),
    concurrencyCall: Number(plan.load.concurrencyCall),
    maxCall: Number(plan.load.maxCall),
    dispatch,
  });
  const timeout = Number(plan.hold) * 1000;
  caller('dial', {
    command: 'MakeCall',
    number: dispatch.target || plan.receiver.startDn,
    timeout: 30000,
    warnRtp: measureRtp,
  });
  caller('connect', { event: 'Connected', timeout: 30000 });
  caller(
    'hold',
    voice
      ? { command: 'PlayAudio', builtinAudio: plan.audio, playbackMode: 'loop', timeout, measureRtp }
      : { event: 'Timeout', timeout, measureRtp },
  );
  caller('release', { command: 'Release' });
  if (peer) addReceiver();
  return flow;
}
