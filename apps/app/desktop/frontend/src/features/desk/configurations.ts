import { z } from 'zod';
import type { Edge, Node } from '@xyflow/react';
import { isPoolLoadPlan } from '@/features/scenario/builder/lib/pool-load-plan';
import { AVAILABLE_CODECS, COMMAND_TYPES, EVENT_TYPES, type PoolLoadPlan } from '@/features/scenario/builder/types/scenario';
import { workspaceStorageKey } from '@/features/workspaces/storage';
import { groupSize } from './group-input';
import { setupSchema, type Setup } from './plan';
import type { RoleBinding } from './materialize';

const key = () => workspaceStorageKey('teleflow:desk-configurations');
export const MAX_CONFIG_BYTES = 2 * 1024 * 1024;
const name = z.string().trim().min(1).max(160);
const id = z.string().min(1).max(256);
const numeric = z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]);
const dial = z.string().regex(/^\+?[\d*#]*$/).max(128);
const group = z.object({
  id, scenarioId: id, rootId: id, label: name, profileId: z.string(), target: dial,
  role: z.enum(['uac', 'uas']), requireAuth: z.boolean().optional(), registerCps: z.string().regex(/^\d+$/), startPaused: z.boolean(),
  group: z.object({ startDn: z.string().regex(/^\d+$/), endDn: z.string().regex(/^\d*$/) }),
  load: z.object({ cps: numeric.optional(), maxCall: numeric.optional(), concurrencyCall: numeric.optional(),
    continueOnCallFailure: z.boolean().optional(), loadPlan: z.custom<PoolLoadPlan>(isPoolLoadPlan).optional() }),
});
const step = z.object({
  label: z.string().optional(), color: z.string().optional(), disabled: z.boolean().optional(),
  template: z.literal(true).optional(), poolRole: z.enum(['uac', 'uas']).optional(), codecs: z.array(z.enum(AVAILABLE_CODECS)).optional(),
  command: z.enum(COMMAND_TYPES).optional(), event: z.enum(EVENT_TYPES).optional(), callId: z.string().optional(),
  timeout: z.number().optional(), sipInstanceId: id.optional(), number: dial.optional(), calledNumber: dial.optional(),
  answerTrigger: z.string().optional(), responseCode: z.number().optional(), measureRtp: z.boolean().optional(),
  warnRtp: z.boolean().optional(), autoRecoverRtp: z.boolean().optional(), builtinAudio: z.string().optional(),
  playbackMode: z.string().optional(), matchMode: z.string().optional(), waitForPeerHangup: z.boolean().optional(),
  requireCancel: z.boolean().optional(), requireRinging: z.boolean().optional(), expectedRejectCode: z.number().optional(),
  dtmfMode: z.string().optional(), afterDtmfNodeId: id.optional(), afterSignalNodeId: id.optional(), minSignalDelayMs: z.number().optional(),
});
const graph = z.object({
  nodes: z.array(z.object({ id, type: z.enum(['phonePool', 'command', 'event']), position: z.object({ x: z.number(), y: z.number() }), data: step })).min(1).max(2048),
  edges: z.array(z.object({ id, source: id, target: id, sourceHandle: z.string().nullish(), targetHandle: z.string().nullish(),
    data: z.object({ branchType: z.enum(['success', 'failure']).optional() }).optional() })).max(4096),
});
const flowSetup = z.object({
  kind: z.literal('flow'), name, registerAuth: z.boolean().optional(), groups: z.array(group).min(1).max(256),
  sources: z.array(z.object({ id, name, flow: graph.optional() })).min(1).max(256),
}).refine(value => {
  const sources = new Map(value.sources.map(source => [source.id, source]));
  return sources.size === value.sources.length && new Set(value.groups.map(g => g.id)).size === value.groups.length &&
    value.groups.every(g => {
      const source = sources.get(g.scenarioId);
      return source && (!source.flow || source.flow.nodes.some(n => n.id === g.rootId && n.type === 'phonePool' && n.data.template && n.data.poolRole === g.role));
    });
}).transform(({ kind, name: title, registerAuth, groups, sources }) => ({
  kind, name: title, registerAuth: registerAuth ?? groups.some(({ requireAuth }) => requireAuth),
  groups: groups.map(({ requireAuth: _legacy, ...binding }) => binding), sources,
}));
const legacyPlan = z.object({ requireCaller: z.boolean().optional(), requireReceiver: z.boolean().optional() });
export type FlowSetup = z.infer<typeof flowSetup>;
export type QuickSetup = { kind: 'quick'; name: string; registerAuth: boolean; plan: z.infer<typeof setupSchema> };
export type Configuration = FlowSetup | QuickSetup;
type Source = { id: string; name: string; flow: { nodes: Node[]; edges: Edge[] } };

function portable(source: Source) {
  const linked = { id: source.id, name: source.name };
  for (const { data } of source.flow.nodes) {
    if (data.filePath || data.digits || data.expectedDigit || data.wanIp || data.targetHost || data.targetUri || data.transferTarget ||
      data.referRecipient || data.targetUser || data.primaryCallId || data.consultCallId || data.intervalMs ||
      (Array.isArray(data.sipHeaders) && data.sipHeaders.length)) return linked;
  }
  const result = graph.safeParse(source.flow);
  return result.success ? { ...linked, flow: result.data } : linked;
}

export function packFlow(title: string, groups: RoleBinding[], sources: Source[], registerAuth: boolean): FlowSetup {
  const used = new Set(groups.map(g => g.scenarioId));
  const included = sources.filter(s => used.has(s.id));
  return flowSetup.parse({ kind: 'flow', name: title, registerAuth, sources: included.map(portable), groups: groups.map(g => ({
    ...g, role: included.find(s => s.id === g.scenarioId)?.flow.nodes.find(n => n.id === g.rootId)?.data.poolRole,
  })) });
}

export function packQuick(title: string, setup: Setup, registerAuth: boolean): QuickSetup {
  return { kind: 'quick', name: name.parse(title), registerAuth, plan: setupSchema.parse(setup) };
}

function parseEntry(raw: unknown): Configuration {
  const meta = z.object({
    kind: z.enum(['flow', 'quick']).optional(), name, registerAuth: z.boolean().optional(), plan: z.unknown().optional(),
  }).parse(raw);
  if (meta.kind === 'flow') return flowSetup.parse(raw);
  const { requireCaller, requireReceiver } = legacyPlan.parse(meta.plan);
  return {
    kind: 'quick', name: meta.name, registerAuth: meta.registerAuth ?? (requireCaller || requireReceiver) ?? false,
    plan: setupSchema.parse(meta.plan),
  };
}

export function decodeBook(raw: string | null): Configuration[] {
  if (!raw) return [];
  const items = z.array(z.unknown()).parse(JSON.parse(raw)).map(parseEntry);
  if (new Set(items.map(item => item.name)).size !== items.length) throw new Error('Duplicate test names');
  return items;
}

export function readBook() {
  const raw = localStorage.getItem(key());
  return { raw, entries: decodeBook(raw) };
}

export function writeBook(previous: string | null, entries: Configuration[]) {
  const raw = JSON.stringify(entries);
  if (localStorage.getItem(key()) !== previous) throw new Error('conflict');
  localStorage.setItem(key(), raw);
  return { raw, entries };
}

function transferable(item: Configuration): Configuration {
  if (item.kind === 'quick') return { ...item, plan: { ...item.plan, profileId: '' } };
  return { ...item, groups: item.groups.map(g => ({ ...g, profileId: '', startPaused: g.role === 'uac' || g.startPaused })) };
}

export function encodeShare(item: Configuration) {
  const json = JSON.stringify({ format: 'teleflow-test', version: 1, setup: transferable(parseEntry(item)) }, null, 2);
  if (new Blob([json]).size > MAX_CONFIG_BYTES) throw new Error('Oversized configuration');
  return json;
}

export function decodeShare(text: string) {
  if (new Blob([text]).size > MAX_CONFIG_BYTES) throw new Error('Oversized configuration');
  const { setup } = z.strictObject({ format: z.literal('teleflow-test'), version: z.literal(1), setup: z.unknown() }).parse(JSON.parse(text));
  return transferable(parseEntry(setup));
}

export function summarize(item: Configuration) {
  if (item.kind === 'flow') return summarizeGroups(item.groups);
  const { mode, match, caller, receiver, load } = item.plan;
  const rows = [];
  if (mode === 'register' || match.mode !== 'listen') rows.push({ group: caller, load: mode === 'register' ? {} : load });
  if (mode !== 'register' && match.mode !== 'external') rows.push({ group: receiver, load: {} });
  return summarizeGroups(rows);
}

type SummaryRow = { group: { startDn: string; endDn: string }; load: RoleBinding['load']; holdSeconds?: number | null };
export function summarizeGroups(rows: SummaryRow[]) {
  let dns = 0, cps = 0, concurrency = 0, total = 0, seconds = 0;
  let fixed = true;
  for (const { group: range, load, holdSeconds } of rows) {
    const size = groupSize({ ...range, endDn: range.endDn || range.startDn });
    dns += size;
    if (load.cps === undefined) continue;
    const stages = load.loadPlan?.stages;
    const rate = Number(stages?.[0]?.cps ?? load.cps);
    const max = Number(load.maxCall ?? size);
    cps += rate;
    total += max;
    const slots = Number(load.concurrencyCall);
    concurrency += stages?.length ? Math.max(...stages.map(s => s.concurrent)) : slots;
    if (stages?.length || !rate || !slots || !max || !holdSeconds) {
      fixed = false;
      continue;
    }
    const batches = Math.floor((max - 1) / slots);
    const lastDial = batches * Math.max(holdSeconds, slots / rate) + ((max - 1) % slots) / rate;
    if (load.loadPlan?.durationSeconds && lastDial >= load.loadPlan.durationSeconds) fixed = false;
    else seconds = Math.max(seconds, Math.ceil(lastDial + holdSeconds));
  }
  return { dns, cps, concurrency, total, seconds: fixed && seconds ? seconds : undefined };
}
