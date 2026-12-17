import { memo } from 'react';
import { ArrowDownLeft, ArrowUpRight, CircleAlert, CircleX, Info, ListTree } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { redactSip } from '../lib/redact-sip';
import type { ActionLog, ActionLogSource } from '../types/execution';
import { formatMessageLabel, formatTime, getEffectiveCallId } from './execution-timeline-model';
import { codecNames, selectedCodec } from './sip-codecs';
import { headerEvidence, wireHint, wireSummary } from '../lib/sip-wire';

const sources: Record<ActionLogSource, string> = { action: 'ACTION', backend: 'BACKEND', library: 'LIB', sip: 'SIP' };
const levelIcons = { info: Info, warning: CircleAlert, error: CircleX };

const searchIndex = new WeakMap<ActionLog, string>();

export function matchesLog(log: ActionLog, query: string) {
  let text = searchIndex.get(log);
  if (text === undefined) {
    const sip = log.sipMessage;
    text = redactSip([
      log.message, log.callId, log.instanceId, log.instanceLabel, log.nodeId, sources[log.source],
      sip && 'SIP', sip?.callId, sip?.method, sip?.note, sip?.audioCodecs, formatMessageLabel(sip),
      sip?.sourceAddr, sip?.destinationAddr, sip?.transport, headerEvidence(sip),
      log.negotiatedAudio?.codec, log.negotiatedAudio?.callId,
    ].join('\n')).toLowerCase();
    searchIndex.set(log, text);
  }
  return text.includes(query);
}

interface ConsoleLogEntryProps {
  log: ActionLog;
  onOpenTimeline?: (callId: string) => void;
}

export const ConsoleLogEntry = memo(function ConsoleLogEntry({ log, onOpenTimeline }: ConsoleLogEntryProps) {
  const { messages: { consoleInspector: copy } } = useI18n();
  const sip = log.sipMessage;
  const source = log.source === 'library' && sip ? 'sip' : log.source;
  const label = formatMessageLabel(sip);
  const wire = wireSummary(sip);
  const callId = getEffectiveCallId(log);
  const displayId = callId && redactSip(callId);
  const link = displayId && formatMessage(copy.timelineLink, { callId: displayId });
  const sent = sip?.direction === 'sent';
  const Arrow = sent ? ArrowUpRight : ArrowDownLeft;
  const Level = levelIcons[log.level];
  const instance = redactSip(log.instanceLabel || log.instanceId || copy.system);
  const showNode = source !== 'sip' && log.nodeId && log.nodeId !== 'system';

  return (
    <li className={cn(
      'flex min-w-0 flex-wrap items-start gap-x-2 gap-y-0.5 border-b border-l-2 border-b-border/60 border-l-transparent px-2 py-1 text-xs leading-5 text-foreground hover:bg-accent/60',
      log.level === 'error' && 'border-l-destructive bg-destructive/5',
      log.level === 'warning' && 'border-l-[var(--flow-event-ink)] bg-[var(--flow-event)]/30',
    )}>
      <span title={copy.level[log.level]} className={cn('mt-0.5 text-muted-foreground',
        log.level === 'warning' && 'text-[var(--flow-event-ink)]', log.level === 'error' && 'text-destructive')}>
        <Level className="size-3.5" aria-hidden="true" />
        <span className="sr-only">{copy.level[log.level]}</span>
      </span>
      <time className="font-mono text-[11px] tabular-nums text-muted-foreground">{formatTime(log.timestamp, sip?.timestampMicros)}</time>
      <span className={cn('inline-flex w-14 shrink-0 justify-center rounded text-[10px] font-semibold tracking-wide',
        source === 'sip' && 'bg-[var(--flow-phone)] text-[var(--flow-phone-ink)]',
        source === 'action' && 'bg-[var(--flow-command)] text-[var(--flow-command-ink)]',
        source === 'backend' && 'bg-muted text-foreground',
        source === 'library' && 'bg-muted text-muted-foreground',
      )}>{sources[source]}</span>
      <span className="min-w-0 flex-1 truncate font-medium text-[var(--accent-text)] @min-[36rem]/log:w-24 @min-[36rem]/log:flex-none"
        title={redactSip(log.instanceId && log.instanceLabel ? `${log.instanceLabel} · ${log.instanceId}` : instance)}>
        {instance}
      </span>
      <div className="flex w-full min-w-0 flex-wrap items-start gap-x-2 pl-5.5 [overflow-wrap:anywhere] @min-[36rem]/log:w-auto @min-[36rem]/log:flex-1 @min-[36rem]/log:pl-0">
        {log.negotiatedAudio
          ? <span title={copy.codecHint}>{copy.connectedAudio} <strong className="font-mono text-[var(--flow-success-text)]">{selectedCodec(log.negotiatedAudio)}</strong></span>
          : (source !== 'sip' || !label) && <span className={cn('whitespace-pre-wrap', log.level === 'error' && 'font-medium text-destructive')}>{redactSip(log.message)}</span>}
        {sip && <span className="inline-flex min-w-0 items-center gap-1.5" title={wireHint(sip)}>
          <span className={cn('inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium', sent ? 'text-[var(--accent-text)]' : 'text-[var(--flow-success-text)]')}>
            <Arrow aria-hidden="true" className="size-3.5" />{sent ? copy.sent : copy.received}
          </span>
          <span className="font-mono font-semibold">{redactSip(label)}</span>
        </span>}
        {wire && <span title={headerEvidence(sip)} className="font-mono text-[11px] text-muted-foreground">{wire}</span>}
        {sip?.note && <span className="text-muted-foreground">{redactSip(sip.note)}</span>}
        {sip?.audioCodecs && <span className="font-mono text-muted-foreground">SDP: {codecNames(sip.audioCodecs)}</span>}
        {showNode && <span className="font-mono text-[11px] text-muted-foreground">{redactSip(log.nodeId)}</span>}
        {callId && displayId && link && (onOpenTimeline ? (
          <Button type="button" variant="link" size="custom" aria-label={link} title={link} onClick={() => onOpenTimeline(callId)}
            className="ml-auto min-w-0 max-w-full shrink gap-1 rounded px-1 font-mono text-[11px] font-normal hover:bg-accent @min-[36rem]/log:max-w-52">
            <ListTree className="size-3.5 shrink-0" aria-hidden="true" /><span className="truncate">{displayId}</span>
          </Button>
        ) : <span className="ml-auto font-mono text-[11px] text-muted-foreground" title={`Call-ID: ${displayId}`}>{displayId}</span>)}
      </div>
    </li>
  );
});
