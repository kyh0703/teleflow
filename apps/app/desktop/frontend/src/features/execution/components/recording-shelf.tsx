import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { useExecutionStore } from '../store/execution-store';
import { trafficKey, type MediaEvidence } from '../lib/rtp-traffic';
import type { MediaIndex } from '../lib/call-evidence';
import { System } from '@wailsio/runtime';
import { AudioLines, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { logApi, type Recording } from '@/features/logs/api';
import { useI18n } from '@/lib/i18n/provider';
import { redactSip } from '../lib/redact-sip';
import { RecordingPlayer } from './recording-player';
import type { RecordingReplay } from '../hooks/use-call-replay';

export interface RecordingArchive {
  archiveRunId?: string;
  recordings: Recording[];
  recordingId: string;
  onSelect: (id: string) => void;
  onDelete?: (id: string) => Promise<void>;
}

type Props = RecordingArchive & {
  savedMedia?: MediaIndex;
  cue?: { id: string; seconds: number };
  replay?: Omit<RecordingReplay, 'seconds'> & { at: number };
  onShowCall?: (id: string) => void;
};

function useRecordingMedia(selected: Recording, archiveRunId?: string, savedMedia?: MediaIndex) {
  const { instanceId, sipCallId } = selected;
  const key = trafficKey(instanceId, sipCallId);
  const live = useExecutionStore(state => !archiveRunId && !savedMedia ? state.rtpTraffic[key]?.media : undefined);
  const saved = savedMedia?.[key]?.media;
  const { data, isError } = useQuery({
    queryKey: ['run', archiveRunId, 'recording-media', key],
    enabled: !!archiveRunId && !saved && !!selected.url,
    staleTime: 30_000,
    gcTime: 60_000,
    queryFn: async ({ signal }): Promise<MediaEvidence | null> => {
      let after: number | undefined;
      do {
        signal.throwIfAborted();
        const page = await logApi.queryEvents(archiveRunId!, {
          sipOnly: true, includeAudio: true, sources: ['engine'], instanceIds: [instanceId], sipCallId, after,
        });
        const found = page.events.find(e => e.instanceId === instanceId && e.rtpDiagnostics?.sipCallId === sipCallId);
        if (found?.rtpDiagnostics) return found.rtpDiagnostics.media;
        after = page.next;
      } while (after);
      return null;
    },
  }, queryClient);
  return { media: saved ?? live ?? data, failed: !saved && isError };
}

export function RecordingShelf({ recordings, recordingId, onSelect, onDelete, cue, replay, onShowCall, archiveRunId, savedMedia }: Props) {
  const { locale, messages: { runLogs: copy } } = useI18n();
  const [busy, setBusy] = useState(false);
  const selected = recordings.find(item => item.id === recordingId) ?? recordings[0];
  const { media, failed } = useRecordingMedia(selected, archiveRunId, savedMedia);
  const label = (item: Recording) => redactSip(item.instanceLabel || item.instanceId);
  const title = (item: Recording) => `${label(item)} · ${new Date(item.startedAt).toLocaleTimeString(locale, { hour12: false })} · ${redactSip(item.sipCallId)}`;
  const currentTitle = title(selected);
  return <section aria-label={copy.recordings} className="@container/recordings max-h-[clamp(5.5rem,46%,14rem)] min-w-0 shrink-0 space-y-1.5 overflow-auto overscroll-contain border-t border-border bg-card px-3 py-2 text-xs">
    <div className="flex min-w-0 items-center gap-1.5">
      <AudioLines className="size-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
      <h3 className="shrink-0 font-semibold @max-[21rem]/recordings:sr-only">{copy.recordings}</h3>
      {recordings.length > 1 ? <SelectField aria-label={copy.recordings} title={currentTitle}
        className="h-7 min-w-0 flex-1 cursor-pointer bg-card px-1.5 py-0 font-mono text-[11px]"
        value={selected.id} onValueChange={onSelect}>
        {recordings.map(rec => <SelectOption key={rec.id} value={rec.id}>{rec === selected ? currentTitle : title(rec)}</SelectOption>)}
      </SelectField> : <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground select-text" title={currentTitle}>{currentTitle}</span>}
      {onShowCall && <Button type="button" size="xs" className="h-7" variant="outline" title={copy.sipCallId} aria-label={`${copy.sip} · ${label(selected)}`} onClick={() => onShowCall(selected.sipCallId)}>SIP</Button>}
      {onDelete && <Button type="button" size="icon-xs" variant="ghost" className="size-7 text-muted-foreground hover:text-destructive" aria-label={copy.deleteRecording} title={copy.deleteRecording} disabled={busy}
        onClick={async () => { setBusy(true); try { await onDelete(selected.id); } finally { setBusy(false); } }}><Trash2 className="size-3.5" /></Button>}
    </div>
    {failed && <p role="status" className="text-muted-foreground">{locale === 'ko' ? 'RTP 이벤트를 불러오지 못했습니다.' : 'Could not load RTP events.'}</p>}
    {selected.url ? <RecordingPlayer key={selected.id} label={label(selected)} url={selected.url} compact seek={cue?.id === selected.id ? cue : undefined}
      markers={media?.markers} startedAt={selected.startedAt}
      replay={replay && { ...replay, seconds: (replay.at - selected.startedAt) / 1000,
        onSeek: seconds => replay.onSeek(selected.startedAt + seconds * 1000),
        onDuration: seconds => replay.onDuration?.(selected.startedAt + seconds * 1000) }}
      onSave={System.IsDesktop() ? logApi.saveRecording : undefined} /> : <p role="status" className="text-muted-foreground">{copy.noRecording}</p>}
  </section>;
}
