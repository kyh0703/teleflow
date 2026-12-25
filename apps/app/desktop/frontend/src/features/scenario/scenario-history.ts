import type { Edge, Node } from '@xyflow/react';
import { z } from 'zod';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { workspaceStorageKey } from '@/features/workspaces/storage';
import { terminalOptions } from '@/features/phone/terminal-options';
import { buildFlowEdgeID } from './builder/lib/flow-ids';
import { branchEdgeOptions } from './builder/lib/flow-connection';
import { isPoolLoadPlan } from './builder/lib/pool-load-plan';
import { normalizeRoleTemplates } from './builder/lib/role-template';
import { isPhoneNodeType, isRoleTemplate, isStartSourceNodeType, NODE_CATEGORIES, normalizeStartSourceNodeType } from './builder/types/scenario';
import type { Scenario } from './hooks/use-scenario-api';

export const historyLimit = 20;
const maxCharacters = 512 * 1024;
const historyKey = (id: string) => workspaceStorageKey(`teleflow-scenario-history:${id}`);
const credentialText = /-----BEGIN |\b(?:bearer|basic|digest)\s+|\b(?:auth(?:Id|orization)?|credential|password|secret|api[-_]?key)\s*[:=]/i;
const barePassword = /(?:^|[\s<])(?!(?:sips?):)[^@\s/:]+:[^@\s/:]+@/i;
const safeText = z.string().refine(value =>
  redactSip(value) === value && !credentialText.test(value) && !barePassword.test(value));
const id = safeText.refine(value => !!value && !Object.hasOwn(Object.prototype, value));
const text = safeText.optional().catch(undefined);
const numeric = z.number().optional();
const count = z.union([z.number(), safeText]).optional();
const flag = z.boolean().optional();
const nodeData = terminalOptions.extend({
  label: text, color: text, disabled: flag, editorLane: text, editorNote: text, editorPinned: flag,
  poolRole: z.enum(['uac', 'uas']).optional(), template: flag, startPaused: flag,
  codecs: z.array(safeText).optional(), startDn: text, endDn: text, dn: text, ani: text,
  register: flag, registerAuth: flag, registerIntervalSeconds: numeric, registerCps: count,
  pbxInstanceId: text, serverId: text, additionalPbxId: text, pbxHost: text, pbxPort: count, pbxTransport: text,
  registrationPolicy: text, secondaryHost: text, secondaryPort: count, secondaryRegisterIntervalSeconds: numeric,
  manualFailback: flag, wsPath: text, wsPeerDn: text, wsWebRTC: flag, tlsServerName: text, srtp: flag,
  useCustomLocalEndpoint: flag, localIp: text, localPort: count, loopbackPeerId: text,
  natBindIp: text, natSipIp: text, natSipPort: count, natMediaIp: text, natSymmetricRtp: flag,
  cps: count, maxCall: count, concurrencyCall: count, continueOnCallFailure: flag,
  valuesEachRowOnce: flag, managedReceiver: flag, loadPlan: z.custom(isPoolLoadPlan).optional(),
  dispatch: z.object({ mode: safeText, target: text, peerId: text, cooldownMs: numeric }).optional(),
  command: text, event: text, callId: text, number: text, targetUri: text, targetUser: text, targetHost: text,
  sourceDn: text, referRecipient: text, transferTarget: text, primaryCallId: text, consultCallId: text,
  timeout: numeric, answerTrigger: text, responseCode: numeric, measureRtp: flag, warnRtp: flag,
  recordAudio: flag, autoRecoverRtp: flag, filePath: text, builtinAudio: text, playbackMode: text,
  dtmfMode: text, intervalMs: numeric, wanIp: text, calledNumber: text, matchMode: text,
  afterDtmfNodeId: text, afterSignalNodeId: text, minSignalDelayMs: numeric, expectedRejectCode: numeric,
  requireCancel: flag, waitForPeerHangup: flag, requireRinging: flag,
});

const graph = z.object({
  nodes: z.array(z.object({
    id, type: z.enum(NODE_CATEGORIES).transform(normalizeStartSourceNodeType), data: nodeData,
    position: z.object({ x: z.number(), y: z.number() }).default({ x: 0, y: 0 }),
  })),
  edges: z.array(z.object({
    source: id, target: id, sourceHandle: safeText.nullish(), targetHandle: safeText.nullish(),
    data: z.object({ branchType: z.enum(['success', 'failure']).optional(), condition: text }).optional(),
  }).transform(edge => ({ ...edge, id: buildFlowEdgeID(edge.source, edge.target) }))),
}).refine(({ nodes, edges }) => {
  const ids = new Set(nodes.map(node => node.id));
  return ids.size === nodes.length && edges.every(edge => ids.has(edge.source) && ids.has(edge.target));
}).transform(({ nodes, edges }): { nodes: Node[]; edges: Edge[] } => ({
  nodes: normalizeRoleTemplates(nodes, edges), edges,
}));

const revision = z.object({
  version: z.number().int().positive(), savedAt: z.number().int().nonnegative().max(8640000000000000),
  restoredFrom: z.number().int().positive().optional(), flow: graph,
});
const archive = z.array(revision).max(historyLimit).refine(entries =>
  entries.every((entry, i) => i === 0 || entry.version < entries[i - 1].version));
export type Revision = z.infer<typeof revision>;
export type ScenarioHistory = { id: string; updatedAt: string; versions: Revision[] };
export class HistoryError extends Error {
  constructor(readonly reason: 'stale' | 'storage' | 'inputs') { super(reason); }
}

function snapshot(json: string) {
  const raw: unknown = JSON.parse(json || '{}');
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && !Object.keys(raw).length) return { nodes: [], edges: [] };
  return graph.parse(raw);
}

function append(versions: Revision[], flow: Revision['flow'], savedAt: number, restoredFrom?: number) {
  const last = versions[0];
  if (last && JSON.stringify(last.flow) === JSON.stringify(flow)) return versions;
  const next = { version: (last?.version ?? 0) + 1, savedAt, restoredFrom, flow };
  return [next, ...versions.slice(0, historyLimit - 1)];
}

export function readScenarioHistory(id: string, saved: Pick<Scenario, 'flow_data' | 'updated_at'>): ScenarioHistory {
  const raw = localStorage.getItem(historyKey(id)) ?? '[]';
  if (raw.length > maxCharacters) throw new HistoryError('storage');
  const versions = archive.parse(JSON.parse(raw));
  const current = append(versions, snapshot(saved.flow_data), Date.parse(saved.updated_at) || 0);
  return { id, versions: current, updatedAt: saved.updated_at };
}

function writeVersions(id: string, versions: Revision[]) {
  const parts: string[] = [];
  let remaining = maxCharacters - 2;
  for (const version of versions) {
    const encoded = JSON.stringify(version);
    if (encoded.length > remaining) {
      if (parts.length < 2) throw new HistoryError('storage');
      break;
    }
    parts.push(encoded);
    remaining -= encoded.length + 1;
  }
  localStorage.setItem(historyKey(id), `[${parts.join(',')}]`);
}

export function recordScenarioSave(id: string, before: Scenario, json: string, restoredFrom?: number) {
  const { versions } = readScenarioHistory(id, before);
  const next = append(versions, snapshot(json), Date.now(), restoredFrom);
  if (next !== versions) writeVersions(id, next);
}

export function removeScenarioHistory(id: string) {
  localStorage.removeItem(historyKey(id));
}

const privateFields = [
  'authId', 'authPassword', 'dnAccounts', 'valuesCsv', 'valuesFileName', 'sipHeaders', 'digits', 'expectedDigit',
  'tlsCaFile', 'tlsCertFile', 'tlsKeyFile',
];
const inputScope = [
  'template', 'poolRole', 'dn', 'startDn', 'endDn', 'register', 'registerAuth', 'pbxInstanceId', 'serverId',
  'pbxHost', 'pbxPort', 'pbxTransport', 'wsPeerDn', 'wsPath', 'tlsServerName', 'secondaryHost', 'secondaryPort',
  'registrationPolicy', 'additionalPbxId', 'command', 'event', 'number', 'targetUri', 'targetHost', 'targetUser',
  'localIp', 'localPort', 'loopbackPeerId', 'calledNumber', 'ani', 'sourceDn', 'disabled',
];
const liveInputs = z.object({ nodes: z.array(z.object({ id, data: z.record(z.string(), z.unknown()) })).default([]) });

function privateRoutes(flow: Revision['flow']) {
  const children = new Map<string, string[]>();
  for (const { source, target } of flow.edges) {
    const links = children.get(source);
    if (links) links.push(target);
    else children.set(source, [target]);
  }
  const routes = new Map<string, string>();
  for (const { type, id, data } of flow.nodes) {
    if (!isStartSourceNodeType(type) && data.command !== 'MakeCall' && data.event !== 'Incoming') continue;
    const scope = JSON.stringify([id, type, ...inputScope.map(key => data[key]), data.dispatch]);
    const descendants = new Set([id]);
    for (const next of descendants) {
      routes.set(next, (routes.get(next) ?? '') + scope);
      for (const child of children.get(next) ?? []) descendants.add(child);
    }
  }
  return routes;
}

export function prepareRestore(view: ScenarioHistory, version: number, saved: Scenario) {
  if (saved.id !== view.id || saved.updated_at !== view.updatedAt) throw new HistoryError('stale');
  const latest = readScenarioHistory(saved.id, saved);
  if (JSON.stringify(latest.versions) !== JSON.stringify(view.versions)) throw new HistoryError('stale');
  const prior = latest.versions.find(item => item.version === version);
  const current = latest.versions[0];
  if (!prior || prior === current) throw new HistoryError('stale');

  const targets = new Map(prior.flow.nodes.map(node => [node.id, node]));
  const live = liveInputs.parse(JSON.parse(saved.flow_data || '{}'));
  const inputs = new Map<string, Record<string, unknown>>();
  let activeRoutes: Map<string, string> | undefined;
  let priorRoutes: Map<string, string> | undefined;
  for (const [index, node] of live.nodes.entries()) {
    const active = current.flow.nodes[index];
    if (isRoleTemplate(active.type, active.data)) continue;
    const fields = privateFields.filter(key => {
      if (isPhoneNodeType(active.type) && (key === 'authId' || key === 'authPassword')) return false;
      const value = node.data[key];
      return Array.isArray(value) ? value.length > 0 : value != null && value !== '';
    });
    for (const key of ['label', 'editorNote', 'targetUri']) {
      if (node.data[key] && !active.data[key] && !safeText.safeParse(node.data[key]).success) fields.push(key);
    }
    if (!fields.length) continue;
    const target = targets.get(node.id);
    if (!target || active.type !== target.type || inputScope.some(key => active.data[key] !== target.data[key])) {
      throw new HistoryError('inputs');
    }
    if (active.type === 'command' || active.type === 'event') {
      activeRoutes ??= privateRoutes(current.flow);
      priorRoutes ??= privateRoutes(prior.flow);
      if (activeRoutes.get(node.id) !== priorRoutes.get(node.id)) throw new HistoryError('inputs');
    }
    inputs.set(node.id, Object.fromEntries(fields.map(key => [key, node.data[key]])));
  }
  const nodes = prior.flow.nodes.map(node => inputs.has(node.id) ? { ...node, data: { ...node.data, ...inputs.get(node.id) } } : node);
  const edges = prior.flow.edges.map(edge => ({ ...branchEdgeOptions, ...edge }));
  try {
    writeVersions(saved.id, latest.versions);
  } catch {
    throw new HistoryError('storage');
  }
  return JSON.stringify({ nodes, edges });
}
