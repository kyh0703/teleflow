import { ArrowDownLeft, ArrowUpRight, Search, SlidersHorizontal, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { selectedCodec } from '@/features/execution/components/sip-codecs';
import { wireHint, wireSummary } from '@/features/execution/lib/sip-wire';
import { formatTime } from '@/features/execution/components/execution-timeline-model';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { LogEvent } from '../api';

export interface LogFilters {
  level: string;
  source: string;
  instance: string;
  callId: string;
  text: string;
}

export const emptyFilters: LogFilters = { level: '', source: '', instance: '', callId: '', text: '' };
const control = 'h-8 bg-card px-2 text-xs text-foreground shadow-none md:text-xs';

export function LogFilterBar({ filters, update }: { filters: LogFilters; update: (next: LogFilters) => void }) {
  const { messages, locale } = useI18n();
  const copy = messages.runLogs;
  const [expanded, setExpanded] = useState(false);
  const issues = filters.level === 'issues';
  const active = (['level', 'source', 'instance', 'callId'] as const).filter(key => filters[key] && !(issues && key === 'level'));
  return (
    <div className="max-h-[48%] shrink-0 space-y-1.5 overflow-auto border-b border-border bg-muted/40 px-3 py-2">
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
        <Input className={cn(control, 'pl-8')} type="search" aria-label={copy.search} placeholder={copy.search}
          value={filters.text} onChange={(event) => update({ ...filters, text: event.target.value })} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="ghost" aria-pressed={issues} className="rounded-lg border border-border text-xs text-muted-foreground aria-pressed:border-destructive/30 aria-pressed:bg-destructive/10 aria-pressed:text-destructive"
          onClick={() => update({ ...filters, level: issues ? '' : 'issues' })}>
          <TriangleAlert aria-hidden="true" />{copy.issuesOnly}
        </Button>
        <Button size="sm" variant="ghost" aria-expanded={expanded} aria-label={copy.filters} onClick={() => setExpanded(!expanded)}
          className="rounded-lg text-xs text-muted-foreground aria-expanded:bg-accent aria-expanded:text-[var(--accent-text)]">
          <SlidersHorizontal aria-hidden="true" />{copy.filters}{active.length > 0 && <span className="font-semibold text-[var(--accent-text)]">{active.length}</span>}
        </Button>
        {(active.length > 0 || issues || filters.text) && (
          <Button size="icon-sm" variant="ghost" title={copy.resetFilters} aria-label={copy.resetFilters} className="ml-auto text-muted-foreground" onClick={() => update(emptyFilters)}><X /></Button>
        )}
      </div>
      {!expanded && active.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {active.map(key => {
            const label = `${copy[key]}: ${redactSip(filters[key])}`;
            return <Button key={key} variant="outline" size="xs" className="max-w-full" title={label}
              aria-label={locale === 'ko' ? `${label} 필터 해제` : `Remove filter: ${label}`} onClick={() => update({ ...filters, [key]: '' })}>
              <span className="truncate">{label}</span><X aria-hidden="true" />
            </Button>;
          })}
        </div>
      )}
      {expanded && (
        <div className="grid grid-cols-2 gap-2">
          <SelectField className={control} aria-label={copy.level} value={filters.level} onValueChange={level => update({ ...filters, level })}>
            <SelectOption value="">{copy.level}: {copy.all}</SelectOption>
            <SelectOption value="issues">{copy.issuesOnly}</SelectOption>
            {['debug', 'info', 'warning', 'error'].map((value) => <SelectOption key={value} value={value}>{value.toUpperCase()}</SelectOption>)}
          </SelectField>
          <SelectField className={control} aria-label={copy.source} value={filters.source} onValueChange={source => update({ ...filters, source })}>
            <SelectOption value="">{copy.source}: {copy.all}</SelectOption>
            {['action', 'engine', 'backend', 'library', 'sip'].map((value) => <SelectOption key={value} value={value}>{value.toUpperCase()}</SelectOption>)}
          </SelectField>
          <Input className={control} aria-label={copy.instance} placeholder={copy.instance} value={filters.instance} onChange={(event) => update({ ...filters, instance: event.target.value })} />
          <Input className={control} aria-label={copy.callId} placeholder={copy.callId} value={filters.callId} onChange={(event) => update({ ...filters, callId: event.target.value })} />
        </div>
      )}
    </div>
  );
}

export function SavedEvents({ events, showCall }: { events: LogEvent[]; showCall: (id: string) => void }) {
  const { messages, locale } = useI18n();
  const copy = messages.runLogs;
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hourCycle: 'h23' });
  return (
    <ol aria-label={copy.events.replace('{count}', String(events.length))} className="divide-y divide-border/60 text-xs">
      {events.map((event) => {
        const sip = event.sipMessage;
        const wire = sip && wireSummary(sip);
        const sipId = String(sip?.callId ?? event.negotiatedAudio?.callId ?? event.rtpDiagnostics?.sipCallId ?? '');
        const warn = event.level === 'warning' || event.level === 'warn';
        const error = event.level === 'error';
        const incoming = sip?.direction === 'received';
        const Direction = incoming ? ArrowDownLeft : ArrowUpRight;
        const source = event.source || event.kind;
        return (
          <li key={event.sequence} title={sip ? wireHint(sip) : undefined} className={cn('grid min-w-0 gap-1.5 border-l-2 border-l-transparent px-3 py-2.5 text-left hover:bg-muted/40',
            warn && 'border-l-[var(--flow-event-ink)] bg-[var(--flow-event)]/25', error && 'border-l-destructive bg-destructive/5')}>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
              <time className="font-mono tabular-nums" dateTime={new Date(event.timestamp).toISOString()}>
                {typeof sip?.timestampMicros === 'number' ? formatTime(event.timestamp, sip.timestampMicros) : clock.format(event.timestamp)}
              </time>
              <span className={cn('font-semibold uppercase', warn && 'text-[var(--flow-event-ink)]', error && 'text-destructive')}>{event.level}</span>
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase">{source}</span>
              <span className="min-w-0 truncate" title={event.instanceId}>{event.instanceLabel || event.instanceId}</span>
              <span className="ml-auto font-mono">#{event.sequence}</span>
            </div>
            <p className="min-w-0 font-mono text-[12px] leading-[1.55] whitespace-pre-wrap wrap-anywhere select-text">
              {sip && source !== 'action' && <span className={cn('mr-2 inline-flex items-center gap-0.5 align-middle text-[11px] font-bold', incoming ? 'text-[var(--flow-command-ink)]' : 'text-[var(--accent-text)]')}>
                <Direction className="size-3.5" aria-hidden="true" />{incoming ? 'RX' : 'TX'}
              </span>}
              {event.negotiatedAudio ? <span className="text-[var(--flow-success-text)]">
                {messages.consoleInspector.connectedAudio} · {selectedCodec(event.negotiatedAudio)}
              </span> : <span>{event.message ? redactSip(event.message) : copy.noMessage}</span>}
            </p>
            {wire && <code className="break-all text-[11px] text-muted-foreground">{wire}</code>}
            {(sipId || event.callId || event.nodeId) && (
              <div className="flex min-w-0 items-center gap-2 font-mono text-[11px] text-muted-foreground">
                {sipId ? (
                  <Button type="button" variant="link" size="custom" className="flex min-w-0 shrink cursor-pointer items-center gap-1 text-[11px] font-normal focus-visible:ring-2 focus-visible:ring-ring" title={sipId} onClick={() => showCall(sipId)}>
                    <span className="truncate">{sipId}</span><ArrowUpRight aria-hidden="true" className="size-3 shrink-0" />
                  </Button>
                ) : event.callId && <span className="truncate" title={event.callId}>{event.callId}</span>}
                {event.nodeId && <span className="ml-auto max-w-[44%] truncate" title={event.nodeId}>{event.nodeId}</span>}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
