import type { ActionLog } from '../execution/types/execution';
import type { TrafficTrack } from '../execution/lib/rtp-traffic';

export type RegistrarEvent = {
  instanceId: string;
  scenarioId: string;
  logRunId?: string;
  role: 'primary' | 'secondary';
  host: string;
  port: number;
  policy: string;
  active: boolean;
  status: 'pending' | 'registered' | 'standby' | 'failed';
  timestamp: number;
  reason: string;
  expires: number;
};
type Traffic = Record<string, TrafficTrack>;
type Outage = {
  detected: number;
  switched?: number;
  restored?: number;
  returned?: number;
  calls: { key: string; received: number }[];
};
export interface RegistrarLine {
  primary?: RegistrarEvent;
  secondary?: RegistrarEvent;
  history: RegistrarEvent[];
  outage?: Outage;
}
export type Registrars = Record<string, RegistrarLine>;

function valid(value: unknown): value is RegistrarEvent {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  return (
    typeof data.instanceId === 'string' &&
    !!data.instanceId &&
    typeof data.scenarioId === 'string' &&
    (data.role === 'primary' || data.role === 'secondary') &&
    typeof data.host === 'string' &&
    typeof data.port === 'number' &&
    Number.isInteger(data.port) &&
    data.port > 0 &&
    data.port <= 65535 &&
    typeof data.timestamp === 'number' &&
    Number.isFinite(data.timestamp) &&
    typeof data.active === 'boolean' &&
    typeof data.status === 'string' &&
    ['pending', 'registered', 'standby', 'failed'].includes(data.status) &&
    typeof data.reason === 'string' &&
    typeof data.policy === 'string' &&
    typeof data.expires === 'number'
  );
}

export function observeRegistrar(state: Registrars, event: unknown, traffic: Traffic): Registrars {
  if (!valid(event)) return state;
  const { instanceId, role, timestamp, status } = event;
  const last = Object.hasOwn(state, instanceId) ? state[instanceId] : undefined;
  const previous = last?.[role];
  if (
    previous &&
    (previous.timestamp > timestamp ||
      (previous.status === status &&
        previous.active === event.active &&
        previous.reason === event.reason &&
        previous.expires === event.expires &&
        previous.host === event.host &&
        previous.port === event.port))
  )
    return state;
  const line: RegistrarLine = { ...last, [role]: event, history: [...(last?.history ?? []).slice(-79), event] };
  if (event.policy === 'independent') return { ...state, [instanceId]: line };
  if (role === 'primary' && status === 'failed' && (!line.outage || line.outage.restored)) {
    const calls = Object.entries(traffic)
      .filter(([, track]) => track.instanceId === instanceId && !track.final)
      .map(([key, track]) => ({ key, received: track.received }));
    line.outage = { detected: timestamp, calls };
  }
  if (line.outage && !line.outage.switched && line.secondary?.active && line.secondary.status === 'registered') {
    line.outage = { ...line.outage, switched: Math.max(line.secondary.timestamp, line.outage.detected) };
  }
  if (line.outage && !line.outage.restored && role === 'primary' && status === 'registered') {
    line.outage = { ...line.outage, restored: timestamp };
  }
  if (line.outage?.restored && !line.outage.returned && role === 'primary' && event.active) {
    line.outage = { ...line.outage, returned: timestamp };
  }
  return { ...state, [instanceId]: line };
}

export function recoverySummary(line: RegistrarLine, messages: ActionLog[], traffic: Traffic) {
  const outage = line.outage;
  if (!outage) return;
  const { detected, switched, restored, returned, calls } = outage;
  const attempts = new Set<string>();
  let answerMs: number | undefined;
  for (const log of messages) {
    const sip = log.sipMessage;
    if (log.instanceId !== line.primary?.instanceId || sip?.method !== 'INVITE' || !sip.callId || sip.inDialog)
      continue;
    const request = sip.direction === 'sent' && !sip.responseCode && !sip.toTag;
    if (switched == null || log.timestamp < switched || (returned && request && log.timestamp >= returned)) continue;
    const key = `${sip.callId}:${sip.cseq}`;
    if (request && !calls.some((c) => traffic[c.key]?.sipCallId === sip.callId)) attempts.add(key);
    if (
      sip.direction === 'received' &&
      sip.responseCode &&
      sip.responseCode >= 200 &&
      sip.responseCode < 300 &&
      attempts.has(key)
    ) {
      answerMs = log.timestamp - detected;
      break;
    }
  }
  return {
    switchMs: switched == null ? undefined : switched - detected,
    answerMs,
    restoredMs: restored == null ? undefined : restored - detected,
    returnMs: returned == null ? undefined : returned - detected,
    total: calls.length,
    continued: calls.filter((item) => (traffic[item.key]?.received ?? 0) > item.received).length,
  };
}
