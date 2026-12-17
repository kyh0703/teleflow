import { redactSip } from '@/features/execution/lib/redact-sip';
import { trafficKey, trafficStatus, type TrafficTrack } from '@/features/execution/lib/rtp-traffic';
import type { ActionLog, InstanceExecutionState } from '@/features/execution/types/execution';
import type { CallRTPPoint } from '@/features/logs/api';
import { mediaIssue } from '@/features/phone/operator-health';
import { phoneScenario, type Line } from '@/features/phone/phone-session';
import type { RegistrarEvent, Registrars } from '@/features/phone/registrars';
import type { Binding, CallPhase, ObservedCall } from './call-board-signals';

type Registration = Binding['status'];
type Route = {
  endpoint: string;
  role?: RegistrarEvent['role'];
  independent?: boolean;
  active?: boolean;
  status: Registration | 'standby';
  at?: number;
  code?: number;
  callId?: string;
};

type Issue = {
  kind: 'registration' | 'expired' | 'failed' | 'lineError' | 'missingRx' | 'stalledRx' | 'digitalSilence' | 'lowMos' | 'payload';
  endpoint?: string;
  at?: number;
  code?: number;
  callId?: string;
  trace?: string;
};

export interface BoardRow {
  key: string;
  dn: string;
  peer?: string;
  phase?: CallPhase | 'idle';
  registration?: Registration;
  routes: Route[];
  callEndpoint?: string;
  trace?: string;
  callId?: string;
  answeredAt?: number;
  endedAt?: number;
  track?: TrafficTrack;
  point?: CallRTPPoint;
  issues: Issue[];
}

interface LineEvidence {
  key: string;
  instanceId: string;
  dn?: string;
  peer?: string;
  label?: string;
  bindings: Binding[];
  phone?: Line;
  registrars?: RegistrarEvent[];
  call?: ObservedCall;
  track?: TrafficTrack;
  point?: CallRTPPoint;
}

interface BoardInput {
  bindings: Binding[];
  calls: Map<string, ObservedCall>;
  traceIds: Set<string>;
  logs: ActionLog[];
  instances: Record<string, InstanceExecutionState>;
  lines: Record<string, Line>;
  registrars: Registrars;
  profileEndpoint?: string;
  runId?: string;
  scenarioId: string | null;
  running: boolean;
  now: number;
  tracks: Record<string, TrafficTrack>;
  quality: Record<string, CallRTPPoint[]>;
}

const qualitySides = new WeakMap<CallRTPPoint[], Map<string, CallRTPPoint>>();

function lastSamples(points: CallRTPPoint[]) {
  let sides = qualitySides.get(points);
  if (!sides) {
    sides = new Map();
    for (const point of points) {
      const last = sides.get(point.instanceId);
      if (!last || point.at >= last.at) sides.set(point.instanceId, point);
    }
    qualitySides.set(points, sides);
  }
  return sides;
}

function registrationRoutes(line: LineEvidence, instance: InstanceExecutionState | undefined, now: number) {
  const routes: Route[] = [];
  for (const binding of line.bindings) {
    const { endpoint, callId, code, expiresAt } = binding;
    const expired = binding.status === 'registered' && expiresAt != null && expiresAt <= now;
    const status = expired ? 'expired' : binding.status;
    routes.push({ endpoint, callId, code, status, at: expired ? expiresAt : binding.at });
  }
  for (const registrar of line.registrars ?? []) {
    const endpoint = `${registrar.host}:${registrar.port}`;
    const route = routes.find((entry) => entry.endpoint === endpoint);
    if (route) {
      route.role = registrar.role;
      if (registrar.policy === 'independent') route.independent = true;
      if (registrar.timestamp >= (route.at ?? 0) && route.status !== 'expired') {
        route.status = registrar.status;
        route.at = registrar.timestamp;
      }
      route.active = registrar.active && route.status === 'registered';
    } else {
      routes.push({ endpoint, role: registrar.role, ...(registrar.policy === 'independent' && { independent: true }), active: registrar.active && registrar.status === 'registered',
        status: registrar.status, at: registrar.timestamp });
    }
  }
  if (instance) {
    const at = instance.completedAt ?? instance.startedAt;
    if (!routes.length) {
      const status = instance.status === 'completed' ? 'registered' : instance.status === 'failed' ? 'failed' : 'pending';
      routes.push({ endpoint: '', status, at });
    } else if (instance.status === 'failed' && !line.bindings.some((binding) => binding.pool)) {
      for (const route of routes) {
        if ((at ?? 0) < (route.at ?? 0)) continue;
        route.status = 'failed';
        route.active = false;
        route.at = at;
      }
    }
  }
  return routes.sort((a, b) => Number(!!b.active) - Number(!!a.active) || Number(!!b.role) - Number(!!a.role) ||
    Number(b.status === 'registered') - Number(a.status === 'registered') || (b.at ?? 0) - (a.at ?? 0));
}

function mediaProblems(row: BoardRow) {
  const { track, point, callId, trace } = row;
  if (track?.warnRtp === false) return;
  if (track && row.phase !== 'held' && track.rxEnabled && track.media?.rxEnabled !== false) {
    const status = trafficStatus(track, row.phase !== 'ended');
    const at = track.timestamp;
    if (status === 'missingRx' || status === 'stalledRx' || (track.final && mediaIssue(track))) {
      row.issues.push({ kind: status === 'stalledRx' ? status : 'missingRx', at, callId, trace });
    } else if (status !== 'ended' && track.rxActive && (track.media?.silentMs ?? 0) >= 1000) {
      row.issues.push({ kind: 'digitalSilence', at, callId, trace });
    }
    if (track.media?.unexpectedPT != null) row.issues.push({ kind: 'payload', code: track.media.unexpectedPT, at, callId, trace });
  }
  if (point?.mos != null && point.mos < 3) row.issues.push({ kind: 'lowMos', at: point.at, callId, trace });
}

function rowFor(line: LineEvidence, input: BoardInput): BoardRow {
  const { phone, call, track, point, instanceId } = line;
  const instance = Object.hasOwn(input.instances, instanceId) ? input.instances[instanceId] : undefined;
  const routes = registrationRoutes(line, instance, input.now);
  const first = routes.find((route) => route.status !== 'standby');
  const registration = first?.status === 'standby' ? undefined : first?.status;
  const callId = phone?.sipCallId || call?.callId;
  const hasCall = !!callId || !!(phone && phone.phase !== 'ready' && phone.peer);
  const registrationTrace = first?.callId ?? (line.bindings.length === 1 ? line.bindings[0].callId : undefined);
  const trace = hasCall ? (callId && input.traceIds.has(callId) ? callId : undefined) : registrationTrace;
  let phase: BoardRow['phase'] = call?.phase;
  if (phone) {
    if (phone.phase === 'error') phase = hasCall ? 'failed' : undefined;
    else phase = phone.phase === 'ready' ? 'idle' : phone.phase;
  }
  if (phase && phase !== 'failed' && phase !== 'cancelled' && (!input.running || track?.final || call?.endedAt != null)) {
    phase = call?.phase === 'failed' || call?.phase === 'cancelled' ? call.phase : 'ended';
  }
  if (registration && registration !== 'registered' && phase === 'idle') phase = undefined;
  if (!phase && input.running && registration === 'registered' && phone?.phase !== 'error') phase = 'idle';
  const peer = phone?.peer || call?.peer || line.peer;
  const row: BoardRow = {
    key: line.key, dn: redactSip(line.dn || line.label || instanceId), peer: peer && redactSip(peer),
    phase, registration, routes, callId: hasCall ? callId : registrationTrace, trace, track, point,
    callEndpoint: call?.endpoint || (phone && !routes.some((route) => route.endpoint) ? input.profileEndpoint : undefined),
    answeredAt: call?.answeredAt, endedAt: call?.endedAt, issues: [],
  };
  for (const route of routes) {
    if (route.status !== 'failed' && route.status !== 'expired') continue;
    if (!route.role && first?.role && (route.at ?? 0) < (first.at ?? 0)) continue;
    const code = route.status === 'failed' && (route.code ?? 0) >= 300 ? route.code : undefined;
    row.issues.push({ kind: route.status === 'expired' ? 'expired' : 'registration', at: route.at,
      endpoint: route.endpoint, code, callId: route.callId, trace: route.callId });
  }
  if (phase === 'failed') {
    row.issues.push({ kind: 'failed', at: call?.endedAt, code: call?.errorCode, callId, trace });
  } else if ((phone?.phase === 'error' || phone?.error) && registration !== 'failed') {
    row.issues.push({ kind: 'lineError', callId, trace });
  }
  mediaProblems(row);
  return row;
}

export function buildBoard(input: BoardInput) {
  const desks = new Map<string, LineEvidence>();
  const pools = new Set<string>();
  function desk(instanceId: string, poolDn?: string) {
    const key = poolDn ? trafficKey(instanceId, poolDn) : instanceId;
    let item = desks.get(key);
    if (!item) {
      item = { key, instanceId, bindings: [] };
      desks.set(key, item);
      if (poolDn) pools.add(instanceId);
    }
    return item;
  }
  if (input.running && (!input.scenarioId || input.scenarioId === phoneScenario)) {
    for (const phone of Object.values(input.lines)) desk(phone.instanceId).phone = phone;
  }
  if (input.running) {
    for (const line of Object.values(input.registrars)) {
      for (const event of [line.primary, line.secondary]) {
        if (!event || (input.scenarioId && event.scenarioId !== input.scenarioId) ||
          (event.logRunId && event.logRunId !== input.runId)) continue;
        (desk(event.instanceId).registrars ??= []).push(event);
      }
    }
  }
  for (const binding of input.bindings) {
    const line = desk(binding.instanceId, binding.pool ? binding.dn : undefined);
    line.bindings.push(binding);
    line.label = binding.label;
    if (binding.registrar) line.peer = binding.dn;
    else line.dn = binding.dn;
  }
  function addCall(call: ObservedCall, track?: TrafficTrack, point?: CallRTPPoint) {
    const line = desk(call.instanceId, call.pool ? call.dn : undefined);
    if (line.phone && call.callId !== line.phone.sipCallId) return;
    const previous = line.call;
    if (previous) {
      const active = input.running && !track?.final && call.endedAt == null && (call.phase !== 'media' || !point?.final);
      const wasActive = input.running && !line.track?.final && previous.endedAt == null && (previous.phase !== 'media' || !line.point?.final);
      if (active !== wasActive ? wasActive : (previous.endedAt ?? previous.at) > (call.endedAt ?? call.at)) return;
    }
    line.call = call;
    line.track = track;
    line.point = point;
    line.label ||= call.label || track?.instanceLabel;
  }
  for (const [key, call] of input.calls) {
    const points = input.quality[`:${call.callId}`];
    addCall(call, input.tracks[key], points && lastSamples(points).get(call.instanceId));
  }
  for (const [key, track] of Object.entries(input.tracks)) {
    if (input.calls.has(key)) continue;
    const { instanceId, sipCallId: callId, timestamp: at } = track;
    const points = input.quality[`:${callId}`];
    addCall({ instanceId, callId, at, phase: 'media' }, track, points && lastSamples(points).get(instanceId));
  }
  for (const [id, points] of Object.entries(input.quality)) {
    const callId = id.slice(1);
    for (const [instanceId, point] of lastSamples(points)) {
      const key = trafficKey(instanceId, callId);
      if (input.calls.has(key) || input.tracks[key]) continue;
      addCall({ instanceId, callId, at: point.at, phase: 'media' }, undefined, point);
    }
  }
  for (const id of Object.keys(input.instances)) if (!pools.has(id)) desk(id);
  for (const log of input.logs) {
    const line = desks.get(log.instanceId);
    if (!line || !log.instanceLabel || line.label) continue;
    const start = input.instances[log.instanceId]?.startedAt;
    if (start != null && log.timestamp >= start) line.label = log.instanceLabel;
  }
  const rows: BoardRow[] = [];
  for (const line of desks.values()) {
    line.dn ||= line.phone?.instanceId || line.call?.dn;
    rows.push(rowFor(line, input));
  }
  return rows;
}
