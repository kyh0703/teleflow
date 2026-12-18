import { getEffectiveCallId } from '@/features/execution/components/execution-timeline-model';
import { trafficKey } from '@/features/execution/lib/rtp-traffic';
import { registrationEndpoint } from '@/features/execution/lib/sip-wire';
import type { ActionLog, SIPMessageDetail } from '@/features/execution/types/execution';
import { registrationSnapshot, type RegistrationObservation } from '@/features/phone/registration-health';

function compare(a: ActionLog, b: ActionLog) {
  const byTime = (a.sipMessage?.timestampMicros ?? a.timestamp * 1000) - (b.sipMessage?.timestampMicros ?? b.timestamp * 1000);
  return byTime || (a.sequence != null && b.sequence != null ? a.sequence - b.sequence : 0);
}

function ordered(logs: ActionLog[]) {
  for (let i = 1; i < logs.length; i++) {
    if (compare(logs[i - 1], logs[i]) > 0) return logs.toSorted(compare);
  }
  return logs;
}

function bindingKey(instanceId: string, dn: string, endpoint: string) {
  return `${instanceId}\0${dn}\0${endpoint}`;
}

export interface Binding extends Pick<RegistrationObservation, 'instanceId' | 'dn' | 'label' | 'status' | 'registrar' | 'expiresAt'> {
  endpoint: string;
  at: number;
  callId?: string;
  pool?: boolean;
  code?: number;
}

export function observeRegistrations(messages: ActionLog[]): Binding[] {
  const logs = ordered(messages);
  let normalized: ActionLog[] | undefined;
  const latest = new Map<string, ActionLog>();
  for (const [index, log] of logs.entries()) {
    const sip = log.sipMessage;
    if (log.source !== 'sip' || sip?.method !== 'REGISTER') continue;
    latest.set(bindingKey(log.instanceId, sip.to || sip.from || '', registrationEndpoint(sip)), log);
    if (!sip.messageType) {
      normalized ??= logs.slice();
      normalized[index] = { ...log, sipMessage: { ...sip, messageType: sip.responseCode ? 'response' : 'request' } };
    }
  }
  return registrationSnapshot(normalized ?? logs, {}, -Infinity).map((row) => {
    const log = latest.get(bindingKey(row.instanceId, row.dn, row.endpoint ?? ''))!;
    const event = row.history.at(-1);
    return {
      instanceId: row.instanceId, label: row.label, dn: row.dn, registrar: row.registrar, pool: log.sipMessage?.pool,
      endpoint: row.endpoint || row.pbxId || '', status: row.status, expiresAt: row.expiresAt,
      at: event?.at ?? log.timestamp, code: event?.code, callId: getEffectiveCallId(log) ?? undefined,
    };
  });
}

export type CallPhase = 'dialing' | 'incoming' | 'ringing' | 'answered' | 'connected' | 'held' | 'ended' | 'failed' | 'cancelled' | 'media';

export interface ObservedCall {
  instanceId: string;
  callId: string;
  label?: string;
  dn?: string;
  pool?: boolean;
  peer?: string;
  endpoint?: string;
  phase: CallPhase;
  at: number;
  answeredAt?: number;
  endedAt?: number;
  errorCode?: number;
  invite?: SIPMessageDetail;
  answer?: SIPMessageDetail;
}

function observeInvite(call: ObservedCall, sip: SIPMessageDetail, at: number) {
  const code = sip.responseCode;
  if (sip.inDialog || (!code && sip.toTag) || call.answeredAt != null) return;
  if (call.endedAt != null && !(call.phase === 'cancelled' && code && code >= 200 && code < 300)) return;
  const outbound = (sip.direction === 'sent') !== Boolean(code);
  if (!code) {
    if (call.invite && call.invite.cseq === sip.cseq) return;
    call.invite = sip;
    call.phase = outbound ? 'dialing' : 'incoming';
  } else if (call.invite && (call.invite.direction === sip.direction ||
    (call.invite.cseq != null && sip.cseq != null && call.invite.cseq !== sip.cseq) ||
    (call.invite.branch && sip.branch && call.invite.branch !== sip.branch))) {
    return;
  }
  call.dn ||= outbound ? sip.from : sip.to;
  call.peer ||= outbound ? sip.to : sip.from;
  if (sip.routeKind === 'pbx' || sip.pbxId) {
    const host = sip.direction === 'sent' ? sip.destinationAddr : sip.sourceAddr;
    call.endpoint ||= host || sip.pbxId;
  }
  if (code === 180) call.phase = 'ringing';
  if (!code || code < 200 || code === 401 || code === 407) return;
  if (code < 300) {
    call.phase = 'answered';
    call.answer = sip;
    call.answeredAt = at;
    call.endedAt = undefined;
  } else {
    call.phase = 'failed';
    call.errorCode = code;
    call.endedAt = at;
  }
}

export function observeCalls(messages: ActionLog[]) {
  const calls = new Map<string, ObservedCall>();
  const traceIds = new Set<string>();
  for (const log of ordered(messages)) {
    const sip = log.sipMessage;
    if (!sip || (log.source === 'action' && !sip.raw)) continue;
    const callId = getEffectiveCallId(log);
    if (!callId) continue;
    traceIds.add(callId);
    if (!log.instanceId || (sip.method !== 'INVITE' && sip.method !== 'BYE' && sip.method !== 'CANCEL' && sip.method !== 'ACK')) continue;
    const key = trafficKey(log.instanceId, callId);
    let call = calls.get(key);
    if (sip.method === 'ACK') {
      const answer = call?.answer;
      if (call?.phase === 'answered' && answer && answer.direction !== sip.direction && answer.cseq === sip.cseq &&
        (!answer.toTag || !sip.toTag || answer.toTag === sip.toTag)) call.phase = 'connected';
      continue;
    }
    if (!call) {
      if (sip.method === 'INVITE' && (sip.inDialog || (!sip.responseCode && sip.toTag))) continue;
      call = {
        instanceId: log.instanceId, label: log.instanceLabel, pool: sip.pool, callId, at: log.timestamp,
        phase: (sip.direction === 'sent') !== Boolean(sip.responseCode) ? 'dialing' : 'incoming',
      };
      calls.set(key, call);
    }
    if (sip.method === 'INVITE') observeInvite(call, sip, log.timestamp);
    else if (call.endedAt == null && sip.method === 'BYE') {
      call.phase = 'ended';
      call.endedAt = log.timestamp;
    } else if (call.endedAt == null && sip.method === 'CANCEL' && !sip.responseCode && call.answeredAt == null) {
      call.phase = 'cancelled';
      call.endedAt = log.timestamp;
    }
  }
  return { calls, traceIds };
}
