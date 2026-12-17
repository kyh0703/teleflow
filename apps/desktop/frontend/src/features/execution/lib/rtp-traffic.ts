const markerNames = {
  en: {
    gap: 'Sequence gap', wrap: 'Sequence wrap', late: 'Late / out of order', duplicate: 'Duplicate', marker: 'RTP marker',
    pt: 'PT', ssrc: 'SSRC', dtmfStart: 'DTMF start', dtmfEnd: 'DTMF end', silence: 'Digital silence', voice: 'Non-silent audio',
    sr: 'RTCP SR', rr: 'RTCP RR',
  },
  ko: {
    gap: '시퀀스 누락', wrap: '시퀀스 순환', late: '지연 / 순서 뒤바뀜', duplicate: '중복', marker: 'RTP 마커',
    pt: 'PT', ssrc: 'SSRC', dtmfStart: 'DTMF 시작', dtmfEnd: 'DTMF 종료', silence: '디지털 무음', voice: '유음',
    sr: 'RTCP SR', rr: 'RTCP RR',
  },
};

export type RTPMarker = {
  at: number;
  side: 'rx' | 'tx';
  kind: keyof typeof markerNames.en;
  seq?: number;
  from?: number;
  to?: number;
  count?: number;
  durationMs?: number;
};

export function mediaMarkers(markers: unknown): RTPMarker[] {
  if (!Array.isArray(markers)) return [];
  return markers.filter((marker): marker is RTPMarker =>
    marker && Number.isFinite(marker.at) && (marker.side === 'rx' || marker.side === 'tx')
    && typeof marker.kind === 'string' && Object.hasOwn(markerNames.en, marker.kind)
    && (marker.seq == null || Number.isInteger(marker.seq))
    && (marker.from == null || Number.isInteger(marker.from))
    && (marker.to == null || Number.isInteger(marker.to))
    && (marker.count == null || Number.isInteger(marker.count))
    && (marker.durationMs == null || Number.isFinite(marker.durationMs) && marker.durationMs >= 0));
}

export function markerLabel(marker: RTPMarker, locale: keyof typeof markerNames) {
  let label = `${marker.side.toUpperCase()} · ${markerNames[locale][marker.kind]}`;
  if (marker.from != null && marker.to != null) label += ` ${marker.from} → ${marker.to}`;
  if (marker.seq != null) label += ` · #${marker.seq}`;
  if (marker.count != null) label += ` ×${marker.count}`;
  if (marker.durationMs != null) label += ` · ${Number(marker.durationMs.toFixed(3))} ms`;
  return label;
}

export interface RTCPReport {
  at: number;
  count: number;
  ssrc: number;
  blocks: number;
  source: number;
  lastSeq: number;
  lost: number;
  jitter: number;
  lossPercent: number;
  packets?: number;
  octets?: number;
  rtpTime?: number;
}

export interface RTPDetails {
  gaps: number;
  missing: number;
  wraps: number;
  late: number;
  duplicates: number;
  ptChanges: number;
  intervals: number;
  intervalMs: number;
  meanIntervalMs: number;
  maxIntervalMs: number;
  ptimeMs?: number;
  silenceMs: number;
  voiceMs: number;
  sr?: RTCPReport;
  rr?: RTCPReport;
}

export interface MediaEvidence {
  localAddr?: string;
  sdpRemote?: string;
  txAddr?: string;
  rxAddr?: string;
  txPT?: number;
  rxPT?: number;
  txSSRC?: number;
  rxSSRC?: number;
  txChanges?: number;
  rxChanges?: number;
  unexpectedPT?: number;
  firstRxAt?: number;
  firstTxAt?: number;
  silentMs?: number;
  maxSilentMs?: number;
  txEnabled?: boolean;
  rxEnabled?: boolean;
  dtmfTx?: number;
  dtmfRx?: number;
  monitored?: boolean;
  rxDetails?: RTPDetails;
  txDetails?: RTPDetails;
  markers?: RTPMarker[];
  markersDropped?: number;
}

export type TrafficSample = {
  logRunId?: string;
  instanceId: string;
  sipCallId: string;
  timestamp: number;
  sent: number;
  received: number;
  rxEnabled: boolean;
  warnRtp?: boolean;
  media?: MediaEvidence;
  recording?: 'active' | 'empty' | 'failed' | 'ready';
  recordingUrl?: string;
  recordingStartedAt?: number;
  instanceLabel?: string;
  rxActive: boolean;
  final: boolean;
};

export type TrafficTrack = TrafficSample & {
  rxSince: number;
  monitored: boolean;
  longestGap: number;
  lastRx?: number;
  lastTx?: number;
};

export function trafficKey(instance: string, call: string) {
  return JSON.stringify([instance, call]);
}

export function nextTraffic(previous: TrafficTrack | undefined, sample: TrafficSample): TrafficTrack {
  const received = sample.received > (previous?.received ?? 0);
  const sent = sample.sent > (previous?.sent ?? 0);
  const continuous = previous?.rxActive && previous.rxEnabled && sample.rxActive && sample.rxEnabled;
  const gap = continuous && !received && !sample.final && previous.lastRx != null
    ? sample.timestamp - previous.lastRx : 0;
  return {
    ...sample,
    monitored: previous?.monitored || (sample.rxActive && sample.rxEnabled) || sample.received > 0,
    longestGap: Math.max(previous?.longestGap ?? 0, gap >= gapMs ? gap : 0),
    rxSince: continuous && !received ? previous.rxSince : sample.timestamp,
    lastRx: received ? sample.timestamp : continuous ? previous.lastRx : undefined,
    lastTx: sent ? sample.timestamp : previous?.lastTx,
  };
}

const gapMs = 1000;
export function trafficStatus(track: TrafficTrack, running: boolean) {
  if (track.final || !running) return 'ended';
  if (!track.rxEnabled) return 'pausedRx';
  if (!track.rxActive) return 'notReading';
  if (track.timestamp - track.rxSince >= gapMs) return track.lastRx == null ? 'missingRx' : 'stalledRx';
  if (track.lastRx == null) return 'waitingRx';
  return track.lastTx != null && track.timestamp - track.lastTx < gapMs ? 'both' : 'rxOnly';
}
