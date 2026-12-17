import { useEffect, useMemo, useState } from 'react';
import { useStoredQuality } from './use-stored-quality';
import { getEffectiveCallId, type TimelineGroup } from '../components/execution-timeline-model';
import { legEvidence } from '../lib/call-evidence';
import { analyzeFaults } from '../lib/fault-diagnosis';
import { analyzeSignals } from '../lib/signal-diagnostics';

export interface RecordingReplay {
  seconds: number;
  playing: boolean;
  speed: number;
  onSeek: (seconds: number) => void;
  onDuration?: (seconds: number) => void;
}

export const replaySpeeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5, 8, 10];

export function useCallReplay(group: TimelineGroup | undefined, runId: string | undefined, running: boolean, recordingStart?: number) {
  const callIds = useMemo(() => [...new Set(group?.messages.filter(log => log.sipMessage?.method !== 'REGISTER')
    .map(getEffectiveCallId).filter((id): id is string => Boolean(id)))], [group]);
  const scope = JSON.stringify([runId, group?.id, callIds]);
  const [session, setSession] = useState({ scope: '', active: false, playing: false, offset: 0, speed: 1 });
  const [recordingEnd, setRecordingEnd] = useState({ scope: '', at: 0 });
  const available = Boolean(runId && group?.rows.length && group.kind !== 'register' && !running);
  const active = available && session.scope === scope && session.active;
  const playing = active && session.playing;
  const quality = useStoredQuality(runId, callIds, active);
  const points = useMemo(() => quality.data && Object.values(quality.data).flat().sort((a,b) => a.at - b.at), [quality.data]);
  const firstSignal = group?.rows[0]?.timestamp ?? 0;
  const first = Math.min(firstSignal, recordingStart ?? firstSignal);
  const last = Math.max(group?.rows.at(-1)?.timestamp ?? first, points?.at(-1)?.at ?? first,
    recordingEnd.scope === scope ? recordingEnd.at : first);
  const duration = Math.max(0, last - first);
  const offset = Math.min(duration, session.scope === scope ? session.offset : 0);
  const at = first + offset;

  useEffect(() => {
    setSession(value => value.scope === scope && available ? value
      : { ...value, scope, active: false, playing: false, offset: 0 });
  }, [scope, available]);


  useEffect(() => {
    if (!playing) return;
    let previous = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const elapsed = (now - previous) * session.speed;
      previous = now;
      setSession(value => {
        const next = Math.min(duration, value.offset + elapsed);
        return { ...value, offset: next, playing: next < duration };
      });
    }, 50);
    return () => window.clearInterval(timer);
  }, [playing, duration, session.speed]);

  function seek(timestamp: number) {
    setSession(value => ({ ...value, offset: Math.min(duration, Math.max(0, timestamp - first)) }));
  }
  function start() {
    setSession(value => ({ scope, active: true, playing: true,
      offset: value.scope === scope && value.offset < duration ? value.offset : 0, speed: value.speed }));
  }
  const visibleGroup = useMemo(() => active && group ? { ...group,
    rows: group.rows.filter(row => row.timestamp <= at), messages: group.messages.filter(log => log.timestamp <= at),
  } : group, [active, group, at]);
  const visiblePoints = useMemo(() => points?.filter(point => point.at <= at) ?? [], [points, at]);
  const fault = useMemo(() => {
    if (!active || !group) return;
    let signal = group.rows.find(row => {
      const code = row.log.sipMessage?.responseCode;
      return code != null && code >= 400 && ![401, 407, 487].includes(code);
    });
    const analysis = analyzeSignals(group);
    const evidence = analysis.legs.map(leg => legEvidence(leg, group, analysis, [], {}, {}));
    for (const finding of analyzeFaults(group, evidence)) {
      for (const row of finding.rows) if (!signal || row.timestamp < signal.timestamp) signal = row;
    }
    const media = points?.find(point => (point.lossPercent ?? 0) > 0 || (point.jitterMs ?? 0) >= 30 || (point.mos != null && point.mos < 4));
    if (signal && (!media || signal.timestamp <= media.at)) {
      return { at: signal.timestamp, instanceId: signal.log.instanceId, rowId: signal.id };
    }
    return media ? { at: media.at, instanceId: media.instanceId, rowId: undefined } : undefined;
  }, [active, group, points]);
  return { available, active, playing, at, offset, duration, speed: session.speed, group: visibleGroup, points: visiblePoints,
    loading: quality.isFetching, failed: quality.isError, faultAt: fault?.at, fault,
    start, seek, retry: () => void quality.refetch(),
    pause: () => setSession(value => ({ ...value, playing: false })),
    stop: () => setSession(value => ({ ...value, offset: 0, playing: false })),
    close: () => setSession(value => ({ ...value, active: false, playing: false })),
    setSpeed: (speed: number) => setSession(value => ({ ...value, speed })),
    extendRecording: (at: number) => setRecordingEnd(value => value.scope === scope && value.at >= at ? value : { scope, at }),
  };
}
