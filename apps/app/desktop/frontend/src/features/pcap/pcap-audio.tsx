import { useMutation } from '@tanstack/react-query';
import { System } from '@wailsio/runtime';
import { AudioLines, LoaderCircle } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { RecordingPlayer } from '@/features/execution/components/recording-player';
import type { RTPMarker } from '@/features/execution/lib/rtp-traffic';
import { logApi } from '@/features/logs/api';
import { useI18n } from '@/lib/i18n/provider';
import queryClient, { runTransientMutation } from '@/lib/query-client';
import { PCAPAudio } from '../../../bindings/teleflow/apps/app/desktop/app';

export const audioMutation = ['pcap', 'audio'] as const;

export function PcapAudio({ token, index, status }: { token: string; index: number; status: string }) {
  const { messages: { pcapImport: copy } } = useI18n();
  const request = useMutation({
    mutationKey: audioMutation,
    mutationFn: async () => PCAPAudio(token, index),
  }, queryClient);
  const track = request.data;
  const markers = useMemo(() => {
    const result: RTPMarker[] = [];
    for (const gap of track?.gaps ?? []) {
      const { side } = gap;
      if (side === 'rx' || side === 'tx') result.push({ ...gap, side, kind: 'gap' });
    }
    return result;
  }, [track]);

  if (status !== 'ready') {
    return <p className="flex items-start gap-2 border-b px-3 py-2 text-xs leading-5 text-muted-foreground">
      <AudioLines aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {copy.audioReason[status as keyof typeof copy.audioReason]}
    </p>;
  }

  return <section aria-label={copy.audio} className="space-y-2 border-b px-3 py-2.5 text-xs">
    {track ? <>
      <RecordingPlayer url={track.url} label={`RX · ${track.rx || '—'} / TX · ${track.tx || '—'}`}
        markers={markers} startedAt={track.startedAt}
        onSave={System.IsDesktop() ? (url, channel) => runTransientMutation(['pcap', 'save-wav'], () => logApi.saveRecording(url, channel)) : undefined} />
      <p className="leading-5 text-muted-foreground">{copy.channels}</p>
    </> : <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button type="button" variant="outline" size="sm" className="text-xs" disabled={request.isPending} onClick={() => request.mutate()}>
          {request.isPending ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" /> : <AudioLines aria-hidden="true" />}
          {request.isPending ? copy.preparing : copy.loadAudio}
        </Button>
        <p className="flex-[1_1_12rem] leading-[1.125rem] text-muted-foreground">{copy.temporary}</p>
      </div>
      {request.isError && <p role="alert" className="rounded-md bg-[var(--flow-failure-bg)] p-2 leading-5 text-destructive">
        {String(request.error).includes('stale') ? copy.errors.stale : copy.audioError}
      </p>}
    </>}
  </section>;
}
