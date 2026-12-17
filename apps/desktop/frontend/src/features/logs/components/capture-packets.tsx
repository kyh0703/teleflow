import { memo, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowRight, ChevronDown, ChevronsLeftRight, ChevronsDown, Search, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { Diagnostic, Message, Snapshot, Stream } from '../capture-api';
import { formatMessage } from '@/lib/i18n/messages';

const tableClass = 'w-full text-left text-xs whitespace-nowrap tabular-nums [&_th]:bg-muted [&_th]:px-3 [&_th]:py-1.5 [&_th]:font-medium [&_th]:text-muted-foreground [&_td]:px-3 [&_td]:py-1.5 [&_tbody_tr]:border-b [&_tbody_tr:hover]:bg-muted/50';
const headingClass = 'operator-section-title flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5';
const scrollClass = 'min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring';
const emptyMessages: Message[] = [];
const emptyStreams: Stream[] = [];
const allCalls = { query: '', exact: false };

type CallFilter = typeof allCalls;
type PacketListProps = {
  time: Intl.DateTimeFormat;
  filter: CallFilter;
  onFilter: (filter: CallFilter) => void;
};

function filterTerm({ query, exact }: CallFilter) {
  return exact ? query : query.trim();
}

function matchingCalls<T extends { callId?: string; ambiguous?: boolean }>(rows: T[], term: string, exact: boolean) {
  if (!term) return rows;
  return rows.filter(({ callId, ambiguous }) => !ambiguous && (exact ? callId === term : callId?.includes(term)));
}

function CallId({ id, onFilter }: { id: string; onFilter: PacketListProps['onFilter'] }) {
  return <Button className="block max-w-48 scroll-mt-12 truncate rounded-xs text-xs font-normal focus-visible:outline-2 focus-visible:outline-ring" type="button" variant="link" size="custom" title={id}
    onClick={() => onFilter({ query: id, exact: true })}>{id}</Button>;
}

function EmptyPackets({ message, hint }: { message: string; hint?: string }) {
  return <div className="grid h-full place-content-center gap-1 p-3 text-center text-xs leading-5 text-muted-foreground">
    <p className="font-medium text-foreground">{message}</p>
    {hint && <p>{hint}</p>}
  </div>;
}

export function CapturePackets({ snapshot }: { snapshot?: Snapshot }) {
  const { locale, messages: { liveCapture: copy } } = useI18n();
  const [filter, setFilter] = useState(allCalls);
  const search = useRef<HTMLInputElement>(null);
  const time = useMemo(() => new Intl.DateTimeFormat(locale, {
    hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
  }), [locale]);
  return <div className="@container flex min-h-[32rem] min-w-0 flex-1 flex-col overflow-auto md:min-h-0">
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
      <div className="relative min-w-0 max-w-96 flex-[1_1_14rem]">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input ref={search} className="h-8 pl-8 text-xs md:text-xs [&::-webkit-search-cancel-button]:hidden"
          type="search" aria-label={copy.filter} placeholder={copy.filter} autoComplete="off" spellCheck={false}
          value={filter.query} onChange={(event) => setFilter({ query: event.target.value, exact: false })} />
      </div>
      {filter.exact && <span className="shrink-0 rounded bg-accent px-1.5 py-0.5 text-[var(--accent-text)]">{copy.exact}</span>}
      {filter.query ? (
        <Button type="button" variant="ghost" size="sm" className="text-xs text-[var(--accent-text)]" onClick={() => {
          setFilter(allCalls);
          search.current?.focus();
        }}>{copy.clearFilter}</Button>
      ) : (
        <p className="hidden text-muted-foreground @2xl:block">
          {locale === 'ko' ? 'Call-ID를 누르면 해당 통화의 SIP와 RTP만 표시합니다.' : 'Select a Call-ID to isolate its SIP and RTP traffic.'}
        </p>
      )}
    </div>
    {!!snapshot?.diagnostics?.length && <CallDiagnostics findings={snapshot.diagnostics} filter={filter} onFilter={setFilter} />}
    <div className="grid min-h-96 flex-1 grid-rows-[3fr_minmax(11rem,2fr)]">
      <SipSequence rows={snapshot?.sip ?? emptyMessages} time={time} filter={filter} onFilter={setFilter} />
      <RtpStreams streams={snapshot?.rtp ?? emptyStreams} time={time} filter={filter} onFilter={setFilter} />
    </div>
  </div>;
}

function CallDiagnostics({ findings, filter, onFilter }: Omit<PacketListProps, 'time'> & { findings: Diagnostic[] }) {
  const { messages } = useI18n();
  const copy = messages.liveCapture;
  const listId = useId();
  const [expanded, setExpanded] = useState(true);
  const term = filterTerm(filter);
  const visible = matchingCalls(findings, term, filter.exact);
  if (!visible.length) return null;

  function row(issue: Diagnostic, title: string, evidence: string, check: string) {
    const { kind, callId, source, destination, cseq, ssrc } = issue;
    return <li key={`${kind}|${callId}|${source}|${destination}|${cseq}|${ssrc}`} aria-label={title}
      className="grid gap-x-3 gap-y-1 px-3 py-1.5 @2xl:grid-cols-[12rem_minmax(0,1fr)] @4xl:grid-cols-[12rem_minmax(0,1fr)_15rem]">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 @2xl:block">
        <strong className="font-semibold text-[var(--flow-event-ink)]">{title}</strong>
        <div className="min-w-0 font-mono"><CallId id={callId} onFilter={onFilter} /></div>
      </div>
      <div className="tabular-nums [overflow-wrap:anywhere]">
        <p>{evidence}</p>
        <p>{kind === 'missing-ack' ? copy.expectedAck : copy.observedRtp}: <span className="font-mono">{source} → {destination}</span></p>
      </div>
      <p className="text-muted-foreground @2xl:col-start-2 @4xl:col-start-3">{check}</p>
    </li>;
  }

  return <section className="flex max-h-[clamp(8rem,24dvh,13rem)] shrink-0 flex-col border-b bg-[var(--flow-event)]/25" aria-label={copy.diagnostics}>
    <h3 className="shrink-0">
      <Button type="button" variant="ghost" size="custom" className={cn(headingClass, 'w-full flex-nowrap rounded-none border-0 text-left font-semibold whitespace-normal hover:bg-muted/40 focus-visible:outline-2 -outline-offset-2')}
        aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(!expanded)}>
        <TriangleAlert className="size-4 shrink-0 text-[var(--flow-event-ink)]" aria-hidden="true" />
        <span className="flex flex-1 flex-wrap items-center gap-x-2">
          <span>{copy.diagnostics}</span>
          <span aria-live="polite" className="text-xs font-normal text-muted-foreground tabular-nums">{visible.length}{term && ` / ${findings.length}`}</span>
          <span className="ml-auto text-[11px] font-normal text-muted-foreground">{copy.diagnosticsHint}</span>
        </span>
        <ChevronDown className={cn('size-4 shrink-0', !expanded && '-rotate-90')} aria-hidden="true" />
      </Button>
    </h3>
    <ul id={listId} hidden={!expanded} tabIndex={0} aria-label={copy.diagnostics}
      className="@container min-h-0 divide-y overflow-auto border-t text-xs focus-visible:outline-2 -outline-offset-2">
      {expanded && visible.map((issue) => {
        const { code, cseq, elapsedMs, packets, ssrc, lost, expected, lossPercent } = issue;
        switch (issue.kind) {
          case 'missing-ack':
            return row(issue, copy.missingAck, formatMessage(copy.missingAckEvidence, { code, cseq, elapsedMs }), copy.missingAckCheck);
          case 'one-way-rtp':
            return row(issue, copy.oneWayRtp, formatMessage(copy.oneWayEvidence, { packets, elapsedMs }), copy.oneWayCheck);
          case 'high-loss':
            return row(issue, copy.highLoss, formatMessage(copy.highLossEvidence, { ssrc, lost, expected, loss: quality(lossPercent, '%') }), copy.highLossCheck);
        }
      })}
    </ul>
  </section>;
}

const SipSequence = memo(function SipSequence({ rows, time, filter, onFilter }: PacketListProps & { rows: Message[] }) {
  const { messages, locale } = useI18n();
  const copy = messages.liveCapture;
  const term = filterTerm(filter);
  const visible = matchingCalls(rows, term, filter.exact);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const last = visible.at(-1)?.sequence;
  useLayoutEffect(() => {
    const list = scroll.current;
    if (list && follow.current) list.scrollTop = list.scrollHeight;
  }, [last, filter]);

  return <section className="flex min-h-0 min-w-0 flex-col border-b" aria-label={copy.sip}>
    <div className={headingClass}>
      <ChevronsLeftRight aria-hidden="true" className="size-4 text-[var(--accent-text)]" /><h3>{copy.sip}</h3>
      <span className="text-xs font-normal text-muted-foreground tabular-nums">{visible.length}{term && ` / ${rows.length}`}</span>
      {visible.length > 1 && <Button type="button" size="xs" variant="ghost" className="ml-auto text-muted-foreground" onClick={() => {
        const list = scroll.current;
        if (!list) return;
        follow.current = true;
        list.scrollTop = list.scrollHeight;
        list.focus({ preventScroll: true });
      }}><ChevronsDown aria-hidden="true" />{messages.runLogs.latest}</Button>}
    </div>
    <div ref={scroll} className={scrollClass} tabIndex={visible.length ? 0 : undefined} onScroll={({ currentTarget }) => {
      follow.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 12;
    }}>
      {!visible.length ? <EmptyPackets message={term ? copy.noMatch : copy.emptySip}
        hint={term ? undefined : locale === 'ko' ? '대상 IP와 SIP 포트를 확인하세요.' : 'Check the target IP and SIP port.'} /> : <table className={tableClass} aria-label={copy.sip}>
        <thead className="sticky top-0 z-10"><tr>
          <th>{messages.runLogs.time}</th><th className="text-right">{copy.endpoint}</th><th className="text-center">{messages.runLogs.message}</th><th>{copy.endpoint}</th><th>{messages.runLogs.callId}</th>
        </tr></thead>
        <tbody>{visible.map((row) => {
          const reversed = row.source > row.destination;
          const left = reversed ? row.destination : row.source;
          const right = reversed ? row.source : row.destination;
          return <tr key={row.sequence} className="font-mono">
            <td>{time.format(row.timestamp)}<div className="text-[11px] text-muted-foreground">#{row.sequence} · {row.transport}</div></td>
            <td className="text-right" aria-label={`${reversed ? copy.destination : copy.source} ${left}`}>{left}</td>
            <td className={cn('min-w-28 border-x text-center font-semibold text-[var(--accent-text)]',
              row.code >= 200 && row.code < 300 && 'text-[var(--flow-success-text)]', row.code >= 400 && 'text-destructive')}>
              {row.code ? `${row.code} ${row.method}` : row.method}
              <div aria-hidden="true" className={cn('relative mt-1.5 h-px bg-current', reversed && 'rotate-180')}>
                <span className="absolute top-1/2 right-0 size-1.5 -translate-y-1/2 rotate-45 border-t border-r border-current" />
              </div>
            </td>
            <td aria-label={`${reversed ? copy.source : copy.destination} ${right}`}>{right}</td>
            <td><CallId id={row.callId} onFilter={onFilter} />
              <div className="text-[11px] text-muted-foreground">CSeq {row.cseq}</div>
            </td>
          </tr>;
        })}</tbody>
      </table>}
    </div>
  </section>;
}, (previous, next) => previous.time === next.time && previous.filter === next.filter && previous.onFilter === next.onFilter
  && previous.rows.length === next.rows.length && previous.rows.at(-1)?.sequence === next.rows.at(-1)?.sequence);

function quality(value: number | null | undefined, unit: string) {
  if (value == null) return '—';
  const display = value > 0 && value < 0.01 ? '<0.01' : Math.round(value * 100) / 100;
  return `${display}${unit}`;
}

function RtpStreams({ streams, time, filter, onFilter }: PacketListProps & { streams: Stream[] }) {
  const { messages, locale } = useI18n();
  const copy = messages.liveCapture;
  const term = filterTerm(filter);
  const visible = matchingCalls(streams, term, filter.exact);
  return <section className="flex min-h-0 min-w-0 flex-col" aria-label={copy.rtp}>
    <div className={headingClass}>
      <Activity aria-hidden="true" className="size-4 text-[var(--accent-text)]" /><h3>{copy.rtp}</h3>
      <span className="text-xs font-normal text-muted-foreground tabular-nums">{visible.length}{term && ` / ${streams.length}`}</span>
      {!!visible.length && <span className="ml-auto text-[11px] font-normal text-muted-foreground">{copy.qualityHint}</span>}
    </div>
    <div className={scrollClass} tabIndex={visible.length ? 0 : undefined}>
      {!visible.length ? <EmptyPackets message={term ? copy.noLinkedRtp : copy.emptyRtp}
        hint={term ? undefined : locale === 'ko' ? 'SDP의 미디어 포트가 RTP 범위에 있는지 확인하세요.' : 'Check that the SDP media ports are in the RTP range.'} /> : <table className={tableClass} aria-label={copy.rtp}>
        <thead className="sticky top-0 z-10"><tr>
          <th>{messages.runLogs.callId}</th><th>{messages.runLogs.endpoints}</th>
          <th className="text-right">{copy.loss}</th><th className="text-right">{copy.jitter}</th>
          <th className="text-right">{copy.packets}<div className="text-[11px]">{copy.bytes}</div></th>
          <th className="text-right">{copy.lastAt}<div className="text-[11px]">{copy.lastSequence}</div></th>
        </tr></thead>
        <tbody>{visible.map((stream) => <tr className="font-mono" key={stream.streamId}>
          <td>
            {stream.ambiguous ? <span className="font-sans text-[var(--flow-event-ink)]">{copy.ambiguous}</span>
              : stream.callId ? <CallId id={stream.callId} onFilter={onFilter} />
              : <span className="font-sans text-muted-foreground">{copy.unlinked}</span>}
            <div className="text-[11px] text-muted-foreground">SSRC {stream.ssrc} · PT {stream.payloadType}</div>
          </td>
          <td className="min-w-36 max-w-56 whitespace-normal [overflow-wrap:anywhere]" aria-label={`${copy.source} ${stream.source} ${copy.destination} ${stream.destination}`}>
            {stream.source}
            <div className="flex items-center gap-1"><ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />{stream.destination}</div>
          </td>
          <td className="text-right">{quality(stream.lossPercent, '%')}</td>
          <td className="text-right">{quality(stream.jitterMs, ' ms')}</td>
          <td className="text-right">{stream.packets}<div className="text-[11px] text-muted-foreground">{stream.bytes}</div></td>
          <td className="text-right">{time.format(stream.lastAt)}<div className="text-[11px] text-muted-foreground">{stream.lastSequence}</div></td>
        </tr>)}</tbody>
      </table>}
    </div>
  </section>;
}
