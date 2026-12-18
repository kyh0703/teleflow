import type { TimelineGroup, TimelineRow } from '../components/execution-timeline-model';
import type { SIPMessageDetail } from '../types/execution';
import { redactSip } from './redact-sip';

export type SignalLeg = {
  callId: string;
  instanceId: string;
  label: string;
  invite?: TimelineRow;
  tryingMs?: number;
  ringingMs?: number;
  progressMs?: number;
  answerMs?: number;
  ackMs?: number;
  durationMs?: number;
  bye?: TimelineRow;
  byeOkMs?: number;
  reason?: { protocol: string; cause?: number; text?: string; row: TimelineRow };
  retransmissions: number;
};

export type SignalDiagnostics = {
  legs: SignalLeg[];
  byePaths: TimelineRow[][];
  retransmissions: Map<string, TimelineRow>;
};

type LegState = {
  leg: SignalLeg;
  invite?: SIPMessageDetail;
  bye?: SIPMessageDetail;
  answer?: TimelineRow;
  seen: Map<string, TimelineRow>;
};

function elapsed(start: TimelineRow, end: TimelineRow) {
  return start.timestampMicros != null && end.timestampMicros != null
    ? (end.timestampMicros - start.timestampMicros) / 1000
    : end.timestamp - start.timestamp;
}

function matchesTags(a: SIPMessageDetail, b: SIPMessageDetail, reverse = false) {
  const from = reverse ? b.toTag : b.fromTag;
  const to = reverse ? b.fromTag : b.toTag;
  return (!a.fromTag || !from || a.fromTag === from) && (!a.toTag || !to || a.toTag === to);
}

function observeTiming(state: LegState, row: TimelineRow, sip: SIPMessageDetail) {
  const { leg, answer } = state;
  const code = sip.responseCode;
  if (sip.method === 'ACK' && !code && answer && leg.invite && leg.ackMs == null) {
    const accepted = answer.log.sipMessage!;
    if (sip.direction !== accepted.direction && sip.cseq === accepted.cseq && matchesTags(accepted, sip)) {
      leg.ackMs = elapsed(leg.invite, row);
    }
    return;
  }
  if (sip.method !== 'INVITE' && sip.method !== 'BYE') return;
  const kind = sip.method === 'INVITE' ? 'invite' : 'bye';
  if (kind === 'invite' && (answer || row.reInvite || !code && (sip.inDialog || sip.toTag))) return;
  const first = leg[kind];
  const request = state[kind];
  if (!code) {
    const initial = first?.log.sipMessage;
    if (request || initial && (initial.direction !== sip.direction || !matchesTags(initial, sip))) return;
    state[kind] = sip;
    leg[kind] ??= row;
    return;
  }
  if (!first || !request || request.direction === sip.direction || request.cseq !== sip.cseq ||
    request.branch !== sip.branch || !matchesTags(request, sip)) return;

  if (code === 401 || code === 407) {
    state[kind] = undefined;
  } else if (kind === 'bye') {
    if (code === 200) leg.byeOkMs ??= elapsed(first, row);
  } else if (code === 100) leg.tryingMs ??= elapsed(first, row);
  else if (code === 180) leg.ringingMs ??= elapsed(first, row);
  else if (code === 183) leg.progressMs ??= elapsed(first, row);
  else if (code >= 200 && code < 300) {
    state.answer = row;
    leg.answerMs = elapsed(first, row);
  }
}

function originalTransmission(state: LegState, row: TimelineRow, sip: SIPMessageDetail) {
  if (!sip.branch || sip.cseq == null) return;
  const key = JSON.stringify([sip.direction, sip.method, sip.responseCode ?? 0, sip.branch, sip.cseq,
    sip.fromTag, sip.toTag, Boolean(row.reInvite || sip.inDialog)]);
  const original = state.seen.get(key);
  if (!original) state.seen.set(key, row);
  return original;
}

export function analyzeSignals(group: TimelineGroup): SignalDiagnostics {
  const legs: SignalLeg[] = [];
  const states = new Map<string, LegState>();
  const retransmissions = new Map<string, TimelineRow>();
  const dialogs = new Map<string, string>();
  const paths = new Map<string, TimelineRow[]>();
  for (const { ids } of group.dialogs ?? []) {
    for (const id of ids) dialogs.set(id, ids[0]);
  }

  for (const row of group.rows) {
    const { instanceId, instanceLabel, sipMessage: sip } = row.log;
    const callId = sip?.callId?.trim();
    if (!sip?.method || !callId || !instanceId) continue;
    const key = JSON.stringify([instanceId, callId]);
    let state = states.get(key);
    if (!state) {
      const leg = { callId, instanceId, label: instanceLabel || instanceId, retransmissions: 0 };
      state = { leg, seen: new Map() };
      states.set(key, state);
      legs.push(leg);
    }
    const { leg } = state;
    const original = originalTransmission(state, row, sip);
    if (original) {
      retransmissions.set(row.id, original);
      leg.retransmissions++;
      continue;
    }
    const protocol = sip.reasonProtocol?.toUpperCase();
    if (protocol && (!leg.reason || protocol === 'Q.850' && leg.reason.protocol !== protocol)) {
      leg.reason = { protocol, cause: sip.reasonCause, text: sip.reasonText && redactSip(sip.reasonText), row };
    }
    observeTiming(state, row, sip);
    if (leg.bye === row) {
      const dialog = dialogs.get(callId) ?? callId;
      const path = paths.get(dialog);
      if (path) path.push(row);
      else paths.set(dialog, [row]);
      const accepted = state.answer?.log.sipMessage;
      if (state.answer && accepted && matchesTags(accepted, sip, accepted.direction === sip.direction)) {
        leg.durationMs = elapsed(state.answer, row);
      }
    }
  }
  return { legs, byePaths: [...paths.values()], retransmissions };
}
