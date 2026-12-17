import { Clipboard, System } from '@wailsio/runtime';
import { Copy } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { redactSip } from '../lib/redact-sip';
import type { ActionLog } from '../types/execution';
import { formatRawLogTitle, formatTime } from './execution-timeline-model';
import { SipSourceView } from './sip-source-view';
import { PacketAudio, type AudioHistory } from './sip-codecs';
import { headerEvidence, wireSummary } from '../lib/sip-wire';

export type RawLoader = (log: ActionLog) => Promise<string | undefined>;

type StoredPacket = { log: ActionLog; loader: RawLoader; source?: string; failed?: boolean };

export function useSipPacket(log?: ActionLog, loader?: RawLoader): PacketState {
  const raw = log?.sipMessage?.raw;
  const local = useMemo(() => raw && redactSip(raw), [raw]);
  const [stored, setStored] = useState<StoredPacket>();
  const [attempt, setAttempt] = useState(0);
  const needsLoad = !!log && !!loader && !local && log.sipMessage?.hasRaw === true;
  useEffect(() => {
    if (!needsLoad) return;
    let active = true;
    loader(log).then(value => {
      if (active) setStored({ log, loader, source: value && redactSip(value) });
    }, () => {
      if (active) setStored({ log, loader, failed: true });
    });
    return () => { active = false; };
  }, [needsLoad, loader, log, attempt]);
  const record = needsLoad && stored?.log === log && stored.loader === loader ? stored : undefined;
  return {
    source: local || record?.source,
    pending: needsLoad && !record,
    failed: !!record?.failed,
    retry: () => { setStored(undefined); setAttempt(n => n + 1); },
  };
}

interface PacketState {
  source?: string;
  pending: boolean;
  failed: boolean;
  retry: () => void;
}

export function PacketNotice({ packet }: { packet: PacketState }) {
  const { messages: { consoleInspector: copy, runLogs } } = useI18n();
  return <div className="p-3 text-xs text-muted-foreground">
    {packet.failed ? <div role="alert" className="flex items-center gap-2 text-destructive">
      {copy.readFailed}<Button size="sm" variant="outline" onClick={packet.retry}>{runLogs.retry}</Button>
    </div> : <p role="status">{packet.pending ? runLogs.loading : copy.unavailable}</p>}
  </div>;
}

export function SipPacket({ log, packet, audio }: { log: ActionLog; packet: PacketState; audio?: AudioHistory }) {
  const { locale, messages: { consoleInspector: copy, runLogs } } = useI18n();
  const { source } = packet;
  const sent = log.sipMessage?.direction === 'sent';
  const title = redactSip(formatRawLogTitle(log, sent ? copy.sent : copy.received));
  const wire = wireSummary(log.sipMessage);
  const headers = headerEvidence(log.sipMessage);
  async function copyMessage(text: string) {
    try {
      if (System.IsDesktop()) await Clipboard.SetText(text);
      else await navigator.clipboard.writeText(text);
      toast.success(runLogs.copied);
    } catch {
      toast.error(copy.copyFailed);
    }
  }

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col border-t">
    <div className="flex min-h-9 shrink-0 items-center gap-2 bg-muted/50 px-2 text-xs">
      <strong className={sent ? 'truncate text-[var(--accent-text)]' : 'truncate text-[var(--flow-success-text)]'} title={title}>{title}</strong>
      <time className="ml-auto font-mono text-[11px] tabular-nums text-muted-foreground">{formatTime(log.timestamp, log.sipMessage?.timestampMicros)}</time>
      {source && <Button size="icon-xs" variant="ghost" aria-label={runLogs.copy} title={runLogs.copy} onClick={() => void copyMessage(source)}>
        <Copy aria-hidden="true" className="size-3.5" />
      </Button>}
    </div>
    {(wire || headers) && <div className="max-h-28 shrink-0 overflow-auto border-b px-2 py-1.5 font-mono text-xs break-all select-text">
      {wire}
      {headers && <div className="whitespace-pre-line text-muted-foreground">{headers}</div>}
    </div>}
    <PacketAudio history={audio} log={log} />
    {source ? <SipSourceView source={source} locale={locale} /> : <PacketNotice packet={packet} />}
  </div>;
}
