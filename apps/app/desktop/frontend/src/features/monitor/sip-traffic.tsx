import { Fragment, useId, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChartBar, ChevronRight, MessagesSquare, Network, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { formatTime } from '@/features/execution/components/execution-timeline-model';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { useWorkspacePanelActions } from '@/layouts/store/workspace-panel-store';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { dialogMessages, dialogsWithSignal, messageLabel, type Traffic } from './monitor-model';

const sentTone = 'text-[var(--accent-text)]';
const receivedTone = 'text-[var(--flow-success-text)]';
const pageSize = 12;

export function TrafficSummary({ traffic }: { traffic: Traffic }) {
  const { messages: { monitor: copy } } = useI18n();
  const readings = [
    { label: copy.traffic, value: traffic.total, icon: MessagesSquare },
    { label: copy.sent, value: traffic.volume.sent, icon: ArrowUpRight, tone: sentTone },
    { label: copy.received, value: traffic.volume.received, icon: ArrowDownLeft, tone: receivedTone },
    { label: copy.callIds, value: traffic.callIds, icon: Network },
  ];
  return (
    <dl className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      {readings.map(({ label, value, icon: Icon, tone }) => (
        <div key={label} className="flex items-center gap-1.5">
          <dt className={cn('flex items-center gap-1 text-muted-foreground', tone)}>
            <Icon aria-hidden className="size-3.5" />{label}
          </dt>
          <dd className="text-[13px] font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DirectionHeaders() {
  const { messages: { monitor: copy } } = useI18n();
  return (
    <>
      <th className={cn('w-11 text-right @min-[35rem]/monitor:w-14', sentTone)} scope="col" title={copy.sent}>TX</th>
      <th className={cn('w-14 pr-4 text-right @min-[35rem]/monitor:w-18', receivedTone)} scope="col" title={copy.received}>RX</th>
    </>
  );
}

export function SignalDistribution({ traffic }: { traffic: Traffic }) {
  const { messages: { monitor: copy } } = useI18n();
  return (
    <section className="operator-panel min-w-0 overflow-hidden" aria-label={copy.distribution}>
      <h2 className="operator-section-title flex items-center gap-2 px-4 py-2.5">
        <ChartBar aria-hidden="true" className="size-4 text-muted-foreground" />{copy.distribution}
      </h2>
      <div className="max-h-80 overflow-y-auto">
        <table className="w-full table-fixed text-left" aria-label={copy.distribution}>
          <thead className="sticky top-0 bg-muted text-xs text-muted-foreground [&_th]:h-9 [&_th]:font-semibold">
            <tr><th className="px-4" scope="col">{copy.signal}</th><DirectionHeaders /></tr>
          </thead>
          <tbody className="divide-y">
            {traffic.distribution.map(([name, { sent, received }]) => (
              <tr key={name} className="hover:bg-muted/50">
                <th scope="row" className="py-2 pl-4 text-left font-mono font-medium">
                  <div className="flex items-center gap-2">
                    <span className="w-24 max-w-3/5 truncate" title={redactSip(name)}>{redactSip(name) || copy.unknown}</span>
                    <span aria-hidden="true" className="flex h-2 flex-1 overflow-hidden rounded-sm bg-muted">
                      <span className="bg-primary" style={{ width: `${sent * 100 / traffic.peak}%` }} />
                      <span className="bg-[var(--flow-success)]" style={{ width: `${received * 100 / traffic.peak}%` }} />
                    </span>
                  </div>
                </th>
                <td className="text-right">{sent}</td><td className="pr-4 text-right">{received}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

interface DialogHistoryProps {
  id: string;
  label: string;
  streams: Traffic['streams'];
  callId: string | null;
}

function DialogHistory({ id, label, streams, callId }: DialogHistoryProps) {
  const { messages: { monitor: copy, consoleInspector } } = useI18n();
  const { showExecutionTimeline } = useWorkspacePanelActions();
  const rows = useMemo(() => dialogMessages(streams, callId), [streams, callId]);
  return (
    <tr className="bg-muted/35">
      <td colSpan={4} className="px-4 py-3">
        {callId && <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 font-mono text-xs [overflow-wrap:anywhere]">{redactSip(callId)}</p>
          <Button type="button" size="xs" variant="outline" aria-haspopup="dialog"
            aria-label={formatMessage(consoleInspector.timelineLink, { callId: redactSip(callId) })}
            onClick={() => showExecutionTimeline(callId)}>
            {copy.ladder}<ArrowUpRight aria-hidden />
          </Button>
        </div>}
        <ol id={id} aria-label={label} className="max-h-60 divide-y overflow-y-auto">
          {rows.map((log, index) => {
            const { direction, from, to, responseCode, method } = log.sipMessage;
            const sent = direction === 'sent';
            const endpoint = from && to ? `${from} → ${to}` : log.instanceLabel || log.instanceId;
            return (
              <li key={log.sequence ?? `${log.id}:${index}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5 text-xs">
                <time className="font-mono text-muted-foreground">{formatTime(log.timestamp)}</time>
                <span className={cn('font-semibold', sent ? sentTone : receivedTone)}>{sent ? 'TX' : 'RX'}</span>
                <span className="font-mono font-medium [overflow-wrap:anywhere]">{messageLabel(log) || copy.unknown}
                  {responseCode && method ? ` · ${redactSip(method)}` : null}
                </span>
                {endpoint && <span className="text-muted-foreground [overflow-wrap:anywhere]">{redactSip(endpoint)}</span>}
              </li>
            );
          })}
        </ol>
      </td>
    </tr>
  );
}

export function DialogTraffic({ traffic }: { traffic: Traffic }) {
  const { messages: { monitor: copy, consoleInspector } } = useI18n();
  const [search, setSearch] = useState('');
  const [signal, setSignal] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [expanded, setExpanded] = useState<string | null>();
  const historyId = useId();
  const query = search.trim().toLowerCase();
  const dialogs = useMemo(() => dialogsWithSignal(traffic, signal), [traffic, signal]);
  const filtered = query ? dialogs.filter(({ callId }) => callId && redactSip(callId).toLowerCase().includes(query)) : dialogs;
  const visible = filtered.length > limit ? filtered.slice(0, limit) : filtered;
  return (
    <section className="operator-panel min-w-0 overflow-hidden" aria-label={copy.dialogs}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <h2 className="operator-section-title flex items-center gap-2">
          <Network aria-hidden className="size-4 text-muted-foreground" />{copy.dialogs}
          <span className="text-xs font-medium text-muted-foreground">{filtered.length}</span>
        </h2>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 @max-[45rem]/monitor:w-full">
          <div className="relative min-w-32 flex-1 @min-[45rem]/monitor:w-52 @min-[45rem]/monitor:flex-none">
            <Search aria-hidden className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
            <Input className="h-8 pl-8 text-[13px] shadow-none md:text-[13px]" type="search" aria-label={copy.filter} placeholder={copy.filter}
              autoComplete="off" spellCheck={false} value={search}
              onChange={(event) => { setSearch(event.target.value); setLimit(pageSize); setExpanded(undefined); }} />
          </div>
          <SelectField className="h-8 w-auto max-w-48 bg-card px-2 text-xs" aria-label={copy.signal}
            value={signal} onValueChange={(value) => { setSignal(value); setLimit(pageSize); setExpanded(undefined); }}>
            <SelectOption value="">{copy.allSignals}</SelectOption>
            {signal && !traffic.distribution.some(([name]) => name === signal) && <SelectOption value={signal}>{redactSip(signal)}</SelectOption>}
            {traffic.distribution.map(([name]) => name && <SelectOption key={name} value={name}>{redactSip(name)}</SelectOption>)}
          </SelectField>
          {(search || signal) && <Button type="button" variant="ghost" size="xs"
            onClick={() => { setSearch(''); setSignal(''); setLimit(pageSize); setExpanded(undefined); }}>{consoleInspector.reset}</Button>}
        </div>
      </div>
      {visible.length === 0 ? <p role="status" className="border-t p-4 text-muted-foreground">{copy.noMatch}</p> : (
        <div className="overflow-x-auto">
        <table aria-label={copy.dialogs} className="w-full min-w-[28rem] table-fixed text-left">
          <thead className="bg-muted text-xs text-muted-foreground [&_th]:h-9 [&_th]:font-semibold">
            <tr><th className="pl-4" scope="col">Call-ID</th><th className="w-1/3" scope="col">{copy.latest}</th><DirectionHeaders /></tr>
          </thead>
          <tbody className="divide-y">
            {visible.map(({ callId, latest, sent, received }) => {
              const open = expanded === callId;
              const id = callId ? redactSip(callId) : copy.missingId;
              const label = formatMessage(copy.messagesFor, { id });
              const message = messageLabel(latest) || copy.unknown;
              const outgoing = latest.sipMessage.direction === 'sent';
              const endpoint = callId && (latest.instanceLabel || latest.instanceId);
              return (
                <Fragment key={callId ?? ''}>
                  <tr className={cn('hover:bg-muted/50', open && 'bg-muted/50')}>
                    <th scope="row" className="py-1.5 pr-2 pl-2 font-normal">
                      <Button type="button" variant="ghost" size="custom" aria-label={label} aria-expanded={open} aria-controls={open ? historyId : undefined} title={id}
                        className="flex w-full items-center justify-start gap-1.5 px-1 py-1 text-left text-[length:inherit] text-[var(--accent-text)] hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                        onClick={() => setExpanded(open ? undefined : callId)}>
                        <ChevronRight aria-hidden="true" className={cn('size-4 shrink-0', open && 'rotate-90')} />
                        <span className="min-w-0">
                          <span className="block truncate font-mono font-medium">{id}</span>
                          {endpoint && <span className="block truncate text-xs text-muted-foreground">{redactSip(endpoint)}</span>}
                        </span>
                      </Button>
                    </th>
                    <td className="py-2">
                      <div className="truncate font-medium" title={message}>
                        <span className={cn('mr-1.5 text-xs', outgoing ? sentTone : receivedTone)}>{outgoing ? 'TX' : 'RX'}</span>{message}
                      </div>
                      <time className="block truncate font-mono text-xs text-muted-foreground">{formatTime(latest.timestamp)}</time>
                    </td>
                    <td className="text-right">{sent}</td><td className="pr-4 text-right">{received}</td>
                  </tr>
                  {open && <DialogHistory id={historyId} label={label} streams={traffic.streams} callId={callId} />}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
      {filtered.length > limit && (
        <div className="border-t p-2 text-center">
          <Button type="button" variant="ghost" size="sm" onClick={() => setLimit(limit + pageSize)}>
            {formatMessage(copy.showMore, { count: filtered.length - limit })}
          </Button>
        </div>
      )}
    </section>
  );
}
