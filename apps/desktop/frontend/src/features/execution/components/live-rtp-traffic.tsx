import { TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { CallMediaControls } from './call-media-controls';
import { useI18n } from '@/lib/i18n/provider';
import { redactSip } from '../lib/redact-sip';
import { trafficKey, trafficStatus } from '../lib/rtp-traffic';
import { mediaPath } from '../lib/call-evidence';
import { useExecutionStore } from '../store/execution-store';
import type { TimelineGroup } from './execution-timeline-model';

interface Props {
  group: TimelineGroup;
  running: boolean;
  runId?: string;
}

export function LiveRTPTraffic({ group, running, runId }: Props) {
  const { messages: { consoleInspector: { rtp: copy } } } = useI18n();
  const tracks = useExecutionStore(state => !runId || runId === state.logRunId ? state.rtpTraffic : undefined);
  const quality = useExecutionStore(state => !runId || runId === state.logRunId ? state.rtpByCall : undefined);
  const legs = useMemo(() => {
    const labels = new Map<string, string>();
    for (const log of group.messages) {
      const id = log.sipMessage?.callId;
      if (id && log.sipMessage?.method === 'INVITE') {
        labels.set(trafficKey(log.instanceId, id), log.instanceLabel || log.instanceId);
      }
    }
    return [...labels];
  }, [group.messages]);
  if (!tracks || !legs.some(([key]) => tracks[key])) return null;
  return <section aria-label={copy.packets} className="flex max-h-[min(45%,14rem)] shrink-0 flex-wrap items-center gap-x-4 gap-y-1 overflow-auto border-b bg-card px-3 py-1.5 text-xs tabular-nums">
    <h3 title={copy.trafficHint} className="font-medium text-muted-foreground">{copy.packets}</h3>
    {legs.map(([key, label]) => {
      const track = tracks[key];
      if (!track) return null;
      const status = trafficStatus(track, running);
      const { media } = track;
      const path = media ? `SDP: ${media.sdpRemote ?? '—'}\nRTP TX: ${mediaPath(media, 'tx')}\nRTP RX: ${mediaPath(media, 'rx')}` : '';
      const point = quality?.[`:${track.sipCallId}`]?.findLast(item => item.instanceId === track.instanceId);
      const gap = status === 'missingRx' || status === 'stalledRx';
      const silence = media?.silentMs ?? 0;
      const silent = !gap && status !== 'ended' && track.rxEnabled && track.rxActive && silence >= 1000;
      const txOnly = gap && track.lastTx != null && track.timestamp - track.lastTx < 1000 && media?.txEnabled !== false;
      const warning = track.warnRtp !== false && (gap || silent);
      const inactive = status === 'notReading' || status === 'pausedRx' || !track.monitored;
      const summary = status === 'ended' && !track.received
        ? `${copy.ended} · ${track.monitored ? copy.missingRx : copy.notReading}`
        : silent ? copy.digitalSilence : status === 'rxOnly' && media?.txEnabled === false ? copy.hold : copy[status];
      return <div key={key} role={warning ? 'alert' : undefined} title={[redactSip(track.sipCallId), path, status === 'notReading' && copy.enableRx].filter(Boolean).join('\n')}
        className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono">
        <strong className="max-w-36 truncate font-semibold">{redactSip(label)}</strong>
        <span>TX {track.sent}</span>
        <span className={warning ? 'font-bold text-destructive' : undefined}>RX {inactive && !track.received ? '—' : track.received}</span>
        {warning ? <span className="inline-flex items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 font-sans font-semibold text-destructive">
          <TriangleAlert aria-hidden="true" className="size-3.5" />{txOnly && `${copy.txOnly} · `}{summary} {((silent ? silence : track.timestamp - track.rxSince) / 1000).toFixed(1)} s
        </span> : <span className={`font-sans font-medium ${status === 'both' ? 'text-[var(--flow-success-text)]' : 'text-muted-foreground'}`}>{summary}</span>}
        {status === 'ended' && track.longestGap > 0 && <span className={`font-sans font-medium ${track.warnRtp === false ? 'text-muted-foreground' : 'text-destructive'}`}>
          {copy.longestGap} {(track.longestGap / 1000).toFixed(1)} s
        </span>}
        {point?.lossPercent != null && point.lossPercent > 0 && <span className="text-[var(--flow-event-ink)]">{copy.loss} {point.lossPercent.toFixed(2)}%</span>}
        {media?.unexpectedPT != null && <span className="font-semibold text-destructive">PT {media.unexpectedPT} !</span>}
        <CallMediaControls track={track} running={running} label={redactSip(label)} />
      </div>;
    })}
  </section>;
}
