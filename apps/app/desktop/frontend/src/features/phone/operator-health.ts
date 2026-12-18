import { trafficKey, trafficStatus, type TrafficTrack } from '../execution/lib/rtp-traffic';
import type { ActionLog } from '../execution/types/execution';

export function callSummary(messages: ActionLog[]) {
  const attempts = new Map<string, { start: number; cseq?: number; answered: boolean }>();
  let answered = 0;
  let elapsed = 0;
  for (const log of messages) {
    const sip = log.sipMessage;
    if (!sip?.callId || sip.method !== 'INVITE' || sip.inDialog) continue;
    const key = trafficKey(log.instanceId, sip.callId);
    const call = attempts.get(key);
    if (sip.direction === 'sent' && !sip.responseCode && !sip.toTag) {
      if (!call) attempts.set(key, { start: log.timestamp, cseq: sip.cseq, answered: false });
      else if (sip.cseq != null && sip.cseq > (call.cseq ?? 0)) call.cseq = sip.cseq;
    } else if (
      sip.direction === 'received' &&
      call &&
      !call.answered &&
      call.cseq === sip.cseq &&
      sip.responseCode &&
      sip.responseCode >= 200 &&
      sip.responseCode < 300
    ) {
      call.answered = true;
      answered++;
      elapsed += log.timestamp - call.start;
    }
  }
  return { attempts: attempts.size, answered, mean: answered ? elapsed / answered : undefined };
}

export function mediaIssue(track: TrafficTrack) {
  if (!track.monitored || !track.sent || track.media?.rxEnabled === false || track.media?.txEnabled === false)
    return false;
  if (track.final) return track.received === 0;
  const status = trafficStatus(track, true);
  return (
    (status === 'missingRx' || status === 'stalledRx') &&
    track.lastTx != null &&
    track.timestamp - track.lastTx < 1000
  );
}

export function checkContinuity(original: string, current: string | undefined, baseline: number, received: number) {
  if (original !== current) return 'lost';
  return received > baseline ? 'media' : 'waiting';
}
