import { useExecutionStore } from '@/features/execution/store/execution-store';
import { trafficKey } from '@/features/execution/lib/rtp-traffic';

export function CanvasTraffic() {
  const packet = useExecutionStore((state) => state.sipMessages.at(-1)?.sipMessage);
  const media = useExecutionStore((state) => {
    const last = state.trafficKeys.at(-1);
    if (!last) return;
    const track = state.rtpTraffic[last];
    if (!track || track.final) return;
    return track;
  });
  const codec = useExecutionStore(
    (state) =>
      media &&
      state.actionLogs.findLast(
        (log) => log.negotiatedAudio?.callId === media.sipCallId && log.instanceId === media.instanceId,
      )?.negotiatedAudio?.codec,
  );
  return (
    <div className="hidden items-center gap-3 border-r px-3 font-mono text-xs tabular-nums @min-[32rem]:flex">
      {packet && (
        <span className="max-w-48 truncate">
          {packet.direction === 'sent' ? 'TX' : 'RX'} {packet.responseCode ?? ''} {packet.method}
        </span>
      )}
      {media && (
        <span
          key={trafficKey(media.instanceId, media.sipCallId)}
          title={media.sipCallId}
          className="hidden text-muted-foreground @min-[46rem]:inline"
        >
          {codec || 'RTP'} · TX {media.sent} / RX {media.monitored ? media.received : '—'}
        </span>
      )}
    </div>
  );
}
