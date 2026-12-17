import { AudioLines, X } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import { mediaPath, type MediaIndex } from '../lib/call-evidence';
import { redactSip } from '../lib/redact-sip';
import { useExecutionStore } from '../store/execution-store';
import type { ActionLog } from '../types/execution';
import { formatTime, type TimelineRow } from './execution-timeline-model';
import type { RecordingArchive } from './recording-shelf';
import { audioHistory, codecNames, selectedCodec, type AudioHistory } from './sip-codecs';
import type { TransferTrace } from './transfer-trace';

export const transferCopy = {
  en: {
    title: 'Transfer trace', close: 'Close transfer trace', anchor: 'Trace from Call-ID',
    note: 'Loaded SIP only. Suggestions are not linked. A reference does not prove transfer success.',
    explicit: 'Explicit', suggested: 'Suggested', ambiguous: 'Ambiguous', missing: 'Not captured', invalid: 'Invalid reference',
    noLinks: 'No cross-call reference found.', legs: 'Call legs', events: 'Transfer and forwarding evidence',
    recording: 'Recording', media: 'Last observed RTP', more: 'Load more saved signals', failed: 'Could not load saved signals.',
  },
  ko: {
    title: '호전환 추적', close: '호전환 추적 닫기', anchor: '추적 기준 Call-ID',
    note: '불러온 SIP 메시지 기준입니다. 추정 구간은 합치지 않으며 참조만으로 전환 성공을 판단하지 않습니다.',
    explicit: '명시적 연결', suggested: '추정', ambiguous: '후보 중복', missing: '미관측', invalid: '참조 불일치',
    noLinks: '다른 통화의 참조가 없습니다.', legs: '통화 구간', events: '호전환·착신전환 근거',
    recording: '녹취', media: '마지막 관측 RTP', more: '저장된 신호 더 불러오기', failed: '저장된 신호를 불러오지 못했습니다.',
  },
};

interface Props {
  trace: TransferTrace;
  anchor: string;
  audio?: AudioHistory;
  logs: ActionLog[];
  runId?: string;
  savedMedia?: MediaIndex;
  archive?: RecordingArchive;
  pages: { loading: boolean; error: boolean; more: boolean; load: () => void };
  onAnchor: (id: string) => void;
  onSignal: (row: TimelineRow) => void;
  onQuality: (id: string) => void;
  onRecording: (id: string, callId: string) => void;
  onClose: () => void;
}

const action = 'rounded px-1.5 py-0.5 text-xs leading-5 font-semibold text-[var(--accent-text)] hover:bg-accent';
const jump = 'block w-full rounded py-1 text-left text-xs leading-5 font-normal whitespace-normal hover:bg-accent';
const noTraffic: MediaIndex = {};

export function TransferTracePanel({ trace, anchor, audio, logs, runId, savedMedia, archive, pages, onAnchor, onSignal, onQuality, onRecording, onClose }: Props) {
  const { locale, messages: { runLogs } } = useI18n();
  const copy = transferCopy[locale];
  const traffic = useExecutionStore(state => savedMedia ?? (runId && state.logRunId !== runId ? noTraffic : state.rtpTraffic));
  const codecs = useMemo(() => {
    if (trace.group.kind === 'pbx' || trace.ids.size === 1) return audio;
    const rows = trace.visible.flatMap(call => [...call.legs.values()].flat());
    return audioHistory({ ...trace.group, rows }, logs);
  }, [trace, audio, logs]);
  return <section aria-label={copy.title} className="min-h-0 min-w-0 shrink-0 basis-[55%] overflow-auto overscroll-contain border-t bg-card text-xs leading-5 wrap-anywhere tabular-nums @min-[54rem]/inspector:basis-[23rem] @min-[54rem]/inspector:border-t-0 @min-[54rem]/inspector:border-l">
    <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-card px-3 py-2">
      <h3 className="shrink-0 font-semibold">{copy.title}</h3>
      <SelectField className="h-7 min-w-0 flex-1 rounded bg-background px-1 py-0 font-mono text-xs" value={anchor} aria-label={copy.anchor}
        onValueChange={onAnchor}>
        {[...trace.calls.values()].map(({ id, first }) => <SelectOption key={id} value={id}>
          {formatTime(first.timestamp)} · {redactSip(id)}
        </SelectOption>)}
      </SelectField>
      <Button type="button" variant="ghost" size="custom" className={action} aria-label={copy.close} title={`${copy.close} (Esc)`} autoFocus onClick={onClose}><X className="size-4" /></Button>
    </header>
    <div className="space-y-1 border-b px-3 py-2">
      <p className="text-[11px] leading-4 text-muted-foreground">{copy.note}</p>
      {pages.loading && <p role="status">{runLogs.loading}</p>}
      {pages.error && <p role="alert" className="text-destructive">{copy.failed}</p>}
      {(pages.more || pages.error) && <Button type="button" variant="ghost" size="custom" className={action} disabled={pages.loading} onClick={pages.load}>{pages.error ? runLogs.retry : copy.more}</Button>}
      {!trace.links.length && !pages.loading && <p>{copy.noLinks}</p>}
      {trace.links.map(({ kind, reason, from, to, candidates }, i) => <div key={i} className="pt-1">
        <span className={kind === 'explicit' ? 'font-semibold text-[var(--flow-success-text)]' : 'font-semibold text-[var(--flow-event-ink)]'}>{copy[kind]}</span>
        <span className="text-muted-foreground"> · {reason}</span>
        <div className="font-mono">{redactSip(from)}{to && <>{kind === 'explicit' ? ' ↔ ' : ' · '}{redactSip(to)}</>}</div>
        {candidates && <div className="font-mono text-muted-foreground">{candidates.map(redactSip).join(' · ')}</div>}
      </div>)}
    </div>
    <h4 className="px-3 pt-2 font-semibold">{copy.legs} · {trace.visible.length}</h4>
    <ol className="divide-y border-b">
      {trace.visible.map(call => <li key={call.id} className="space-y-1.5 px-3 py-2">
        <div className="font-mono text-[11px] text-muted-foreground">{formatTime(call.first.timestamp, call.first.timestampMicros)}
          {call.first.log.sipMessage?.from && call.first.log.sipMessage.to && <> · {redactSip(call.first.log.sipMessage.from)} → {redactSip(call.first.log.sipMessage.to)}</>}
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <code className="font-semibold">{redactSip(call.id)}</code>
          <Button type="button" variant="ghost" size="custom" aria-label={`RTP · ${redactSip(call.id)}`} className={action} onClick={() => onQuality(call.id)}>RTP</Button>
        </div>
        {[...call.legs].map(([key, rows]) => {
          const first = rows[0];
          const { instanceId, instanceLabel } = first.log;
          const endpoint = redactSip(instanceLabel || instanceId);
          const label = `${endpoint} · ${redactSip(call.id)}`;
          const track = traffic[key];
          const media = track?.media;
          const recordings = archive ? archive.recordings.filter(rec => rec.instanceId === instanceId && rec.sipCallId === call.id && rec.url)
            : track?.recording === 'ready' && track.recordingUrl && track.recordingStartedAt != null ? [{ id: key, startedAt: track.recordingStartedAt }] : [];
          return <div key={key} className="border-l-2 border-border pl-2">
            <div className="flex flex-wrap items-baseline gap-1">
              <span className="mr-auto font-medium">{endpoint}</span>
              <Button type="button" variant="ghost" size="custom" className={action} aria-label={`SIP · ${label}`} onClick={() => onSignal(first)}>SIP</Button>
              {recordings.map(rec => <Button type="button" variant="ghost" size="custom" key={rec.id} className={`${action} inline-flex items-center gap-1`}
                aria-label={`${copy.recording} · ${label}${recordings.length > 1 ? ` · ${formatTime(rec.startedAt)}` : ''}`} onClick={() => onRecording(rec.id, call.id)}>
                <AudioLines className="size-3.5" aria-hidden="true" />{copy.recording}{recordings.length > 1 && ` · ${formatTime(rec.startedAt)}`}
              </Button>)}
            </div>
            {media && (media.txAddr || media.rxAddr) && <div className="font-mono text-[11px] text-muted-foreground">
              <p className="font-sans">{copy.media}</p>
              {media.txAddr && <p>TX {redactSip(mediaPath(media, 'tx'))}</p>}
              {media.rxAddr && <p>RX {redactSip(mediaPath(media, 'rx'))}</p>}
            </div>}
            {rows.map(row => {
              const sip = row.log.sipMessage!;
              const exchange = codecs?.exchanges.get(row.log);
              const codec = exchange?.response === row.log && exchange.selected;
              if (!sip.sdpAudioAddr && !sip.audioCodecs && !codec) return null;
              return <Button key={row.id} type="button" variant="ghost" size="custom" className={`${jump} font-mono text-[11px]`} onClick={() => onSignal(row)}>
                <span className="text-muted-foreground">{formatTime(row.timestamp, row.timestampMicros)} · {sip.direction === 'sent' ? 'TX' : 'RX'}</span>
                {(sip.sdpAudioAddr || sip.audioCodecs) && <span className="block">SDP · {redactSip(sip.sdpAudioAddr ?? '')} {codecNames(sip.audioCodecs)}</span>}
                {codec && <span className="block font-semibold text-[var(--flow-success-text)]">{selectedCodec(codec)}</span>}
              </Button>;
            })}
          </div>;
        })}
      </li>)}
    </ol>
    {!!trace.events.length && <div className="px-3 py-2">
      <h4 className="font-semibold">{copy.events}</h4>
      <ol className="divide-y">{trace.events.map(({ row, fields }) => {
        const sip = row.log.sipMessage!;
        return <li key={row.id}><Button type="button" variant="ghost" size="custom" className={jump} onClick={() => onSignal(row)}>
          <span className="block font-mono text-[11px] text-muted-foreground">{formatTime(row.timestamp, row.timestampMicros)} · {redactSip(sip.callId!)}</span>
          <strong>{sip.direction === 'sent' ? 'TX' : 'RX'} {redactSip(sip.method ?? '')} {sip.responseCode}</strong>
          {fields.map(field => <code key={field} className="block text-[11px]">{redactSip(field)}</code>)}
        </Button></li>;
      })}</ol>
    </div>}
  </section>;
}
