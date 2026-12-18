import type { CallRTPPoint } from '@/features/logs/api';
import { getEffectiveCallId, resolveRowLaneIds, type TimelineGroup, type TimelineRow } from '../components/execution-timeline-model';
import type { ActionLog } from '../types/execution';
import { redactSip } from './redact-sip';
import type { SignalDiagnostics, SignalLeg } from './signal-diagnostics';
import { trafficKey, type MediaEvidence, type TrafficSample } from './rtp-traffic';
import { wireHint } from './sip-wire';

export type MediaIndex = Record<string, TrafficSample>;
export type QualityIndex = Record<string, CallRTPPoint[]>;

export function mediaPath(media: MediaEvidence, side: 'tx' | 'rx') {
  const endpoint = side === 'tx' ? media.txAddr : media.rxAddr;
  if (!endpoint) return '—';
  const local = media.localAddr || '—';
  return side === 'tx' ? `${local} → ${endpoint}` : `${endpoint} → ${local}`;
}

export function packetRoute(group: TimelineGroup, row: TimelineRow) {
  const { fromLaneId, toLaneId } = resolveRowLaneIds(row, group.lanes);
  const name = (id?: string) => redactSip(group.lanes.find(lane => lane.id === id)?.label ?? '—');
  return `${name(fromLaneId)} → ${name(toLaneId)}`;
}

export function legEvidence(leg: SignalLeg, group: TimelineGroup, analysis: SignalDiagnostics, logs: ActionLog[], traffic: MediaIndex, quality: QualityIndex) {
  const key = trafficKey(leg.instanceId, leg.callId);
  const track = traffic[key];
  const point = quality[`:${leg.callId}`]?.findLast(p => p.instanceId === leg.instanceId);
  const info = { tx: 0, rx: 0 };
  const history = [];
  const packets = [];
  for (const row of group.rows) {
    if (row.log.instanceId !== leg.instanceId || getEffectiveCallId(row.log) !== leg.callId) continue;
    const sip = row.log.sipMessage!;
    const original = analysis.retransmissions.get(row.id);
    if (sip.dtmfInfo && !original) info[sip.direction === 'sent' ? 'tx' : 'rx']++;
    packets.push({ row, original });
  }
  for (const log of logs) {
    const audio = log.negotiatedAudio;
    if (log.instanceId !== leg.instanceId || audio?.callId !== leg.callId) continue;
    const response = packets.find(({ row }) => {
      const sip = row.log.sipMessage!;
      return sip.method === 'INVITE' && sip.cseq === audio.cseq && sip.responseCode != null && sip.responseCode >= 200 && sip.responseCode < 300 &&
        (!audio.branch || audio.branch === sip.branch) && (!audio.toTag || audio.toTag === sip.toTag) && row.timestamp <= log.timestamp;
    });
    if (response) history.push({ at: log.timestamp, audio, row: response.row });
  }
  return { key, leg, track, point, info, history, packets };
}

export type LegEvidence = ReturnType<typeof legEvidence>;

export function diagnosticReport(group: TimelineGroup, analysis: SignalDiagnostics, evidence: LegEvidence[]) {
  return JSON.stringify({
    capturedAt: new Date().toISOString(), scope: 'visible SIP trace',
    byePaths: analysis.byePaths.map(path => path.map(row => ({ at: row.timestamp, route: packetRoute(group, row) }))),
    endpoints: evidence.map(({ leg, track, point, info, history }) => ({
      endpoint: redactSip(leg.label), callId: redactSip(leg.callId), retransmissions: leg.retransmissions,
      fromInviteMs: { trying: leg.tryingMs, ringing: leg.ringingMs, progress: leg.progressMs, answer: leg.answerMs, ack: leg.ackMs },
      durationMs: leg.durationMs, byeOkMs: leg.byeOkMs,
      rtp: track && { sent: track.sent, received: track.received, media: track.media },
      quality: point && { at: point.at, lossPercent: point.lossPercent, jitterMs: point.jitterMs, mos: point.mos },
      info, codecs: history.map(({ at, audio }) => ({ at, cseq: audio.cseq, codec: redactSip(audio.codec), clockRate: audio.clockRate, txPayload: audio.txPayload, rxPayload: audio.rxPayload })),
    })),
    signals: group.rows.map(row => ({
      timestampMicros: row.timestampMicros ?? row.timestamp * 1000, label: redactSip(row.label), route: packetRoute(group, row),
      direction: row.log.sipMessage?.direction, callId: redactSip(getEffectiveCallId(row.log) ?? ''), cseq: row.log.sipMessage?.cseq,
      addresses: wireHint(row.log.sipMessage), retransmission: analysis.retransmissions.has(row.id),
    })),
  }, null, 2);
}
