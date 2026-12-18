import { ArrowLeft, ChevronLeft, ChevronRight, GitCompareArrows, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SipTimeline } from '@/features/execution/components/execution-timeline';
import { formatTime } from '@/features/execution/components/execution-timeline-model';
import { SipSourceView } from '@/features/execution/components/sip-source-view';
import type { ActionLog } from '@/features/execution/types/execution';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { Call, Message } from '../../../bindings/teleflow/internal/app/pcapimport/models';

const pageSize = 200;
const noLiveMedia = {};

function matches(m: Message, focus: Message | Call) {
  if (m.callId !== focus.callId || m.transport !== focus.transport) return false;
  if ((m.method === 'REGISTER') !== ('method' in focus && focus.method === 'REGISTER')) return false;
  const a = 'caller' in focus ? focus.caller : focus.sourceAddr;
  const b = 'receiver' in focus ? focus.receiver : focus.destinationAddr;
  return (m.sourceAddr === a && m.destinationAddr === b) || (m.sourceAddr === b && m.destinationAddr === a);
}

function asTimeline(rows: Message[], start: number, end: number) {
  const first = rows.find(m => m.method === 'INVITE' && !m.code && !m.inDialog) ?? rows[0];
  const origin = (first.method === 'REGISTER') === Boolean(first.code) ? first.sourceAddr : first.destinationAddr;
  const logs: ActionLog[] = [];
  for (let index = start; index < end; index++) {
    const m = rows[index];
    const sent = m.sourceAddr === origin;
    logs.push({
      id: String(index), sequence: index, timestamp: Math.floor(m.timestampMicros / 1000), nodeId: '',
      instanceId: `pcap:${origin}`, instanceLabel: origin, level: 'info', source: 'sip', message: m.method,
      sipMessage: {
        callId: m.callId, direction: sent ? 'sent' : 'received', messageType: m.code ? 'response' : 'request',
        timestampMicros: m.timestampMicros, sourceAddr: m.sourceAddr, destinationAddr: m.destinationAddr,
        from: m.code ? m.destinationAddr : m.sourceAddr, to: m.code ? m.sourceAddr : m.destinationAddr,
        transport: m.transport, method: m.method, cseq: m.cseq, branch: m.branch, inDialog: m.inDialog,
        fromTag: m.fromTag, toTag: m.toTag,
        responseCode: m.code || undefined, reasonPhrase: m.reason, hasRaw: true,
      },
    });
  }
  return { logs, loadRaw: async (log: ActionLog) => rows[Number(log.id)].raw };
}

export function PcapFlow({ flow, call }: { flow: Message[]; call?: Call }) {
  const { locale, messages: { pcapImport: copy } } = useI18n();
  const [focus, setFocus] = useState<Message | Call | undefined>(call);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<number>();
  const messageButton = useRef<HTMLButtonElement>(null);
  const rows = useMemo(() => focus ? flow.filter(m => matches(m, focus)) : flow, [flow, focus]);
  const packet = selected === undefined ? undefined : rows[selected];
  const start = page * pageSize;
  const end = Math.min(start + pageSize, rows.length);
  const untimed = useMemo(() => rows.some(m => m.untimed), [rows]);
  const timeline = useMemo(() => focus && !untimed && rows.length ? asTimeline(rows, start, end) : undefined,
    [focus, untimed, rows, start, end]);

  function changePage(next: number) {
    setPage(next);
    setSelected(undefined);
  }

  function showLeg(message: Message) {
    setFocus(message);
    changePage(0);
  }

  return (
    <section aria-label={copy.flow} className="operator-panel min-w-0 overflow-hidden">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2 text-xs">
        {focus ? <>
          <Button type="button" size="sm" variant="outline" onClick={() => {
            setFocus(undefined);
            changePage(rows.length ? Math.floor(flow.indexOf(rows[start]) / pageSize) : 0);
          }}><ArrowLeft aria-hidden="true" />{copy.allMessages}</Button>
          <code className="min-w-0 flex-[1_1_10rem] truncate select-text" title={focus.callId}>{focus.callId}</code>
        </> : <>
          <h2 className="operator-section-title">{copy.wire}</h2>
          <p className="min-w-0 flex-[1_1_18rem] leading-5 text-muted-foreground">{copy.flowHint}</p>
        </>}
        {rows.length > pageSize && <div className="flex items-center gap-1.5 tabular-nums">
          <Button type="button" variant="ghost" size="icon-sm" aria-label={copy.previous} disabled={!page} onClick={() => changePage(page - 1)}><ChevronLeft /></Button>
          {start + 1}–{end} / {rows.length}
          <Button type="button" variant="ghost" size="icon-sm" aria-label={copy.next} disabled={end >= rows.length} onClick={() => changePage(page + 1)}><ChevronRight /></Button>
        </div>}
        {untimed && <p className="basis-full text-[var(--flow-event-ink)]">{copy.untimed}</p>}
      </header>
      {focus && !rows.length ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">{copy.noLeg}</p>
      ) : timeline ? (
        <div className="h-[clamp(28rem,100dvh-17rem,52rem)] min-w-0">
          <SipTimeline key={page} compact callMessages={timeline.logs} loadRawMessage={timeline.loadRaw} savedMedia={noLiveMedia} />
        </div>
      ) : (
        <div className="flex h-[clamp(25rem,100dvh-17rem,52rem)] min-w-0 flex-col @min-[62rem]/pcap:flex-row">
          <div key={page} className="min-h-0 min-w-0 flex-1 overflow-auto scroll-pt-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" tabIndex={0}>
            <table className="w-full text-left text-xs whitespace-nowrap" aria-label={copy.wire}>
              <thead className="sticky top-0 z-10 bg-muted text-muted-foreground [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium">
                <tr><th>{copy.clock}</th><th>{copy.message}</th><th>{copy.path}</th><th>CSeq</th><th>Call-ID</th></tr>
              </thead>
              <tbody className="divide-y font-mono [&_td]:px-3 [&_td]:py-1">
                {(rows.length <= pageSize ? rows : rows.slice(start, end)).map((m, index) => (
                  <tr key={index} className={cn('hover:bg-muted/60', packet === m && 'bg-accent')}>
                    <td className="text-muted-foreground">{m.untimed ? '—' : formatTime(Math.floor(m.timestampMicros / 1000), m.timestampMicros)}</td>
                    <td><Button ref={packet === m ? messageButton : undefined} type="button" variant="link" size="custom" aria-pressed={packet === m}
                      className={cn('rounded-xs py-1.5 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-ring',
                        m.code >= 400 ? 'text-destructive' : m.code >= 300 ? 'text-[var(--flow-event-ink)]' : m.code >= 200 ? 'text-[var(--flow-success-text)]' : 'text-[var(--accent-text)]')}
                      onClick={() => setSelected(m === packet ? undefined : start + index)}>
                      {m.code ? `${m.code} ${m.reason ?? ''} (${m.method})` : m.method}
                    </Button></td>
                    <td className="select-text"><span className="text-muted-foreground">{m.transport}</span> {m.sourceAddr} → {m.destinationAddr}</td>
                    <td>{m.cseq}</td>
                    <td>{focus ? m.callId : <Button type="button" variant="link" size="custom" title={m.callId} onClick={() => showLeg(m)}
                      className="flex max-w-64 items-center gap-1.5 rounded-xs py-1.5 text-xs font-normal focus-visible:outline-2 focus-visible:outline-ring">
                      <GitCompareArrows aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{m.callId}</span>
                    </Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {packet && <section aria-label={copy.raw} className="flex min-h-0 min-w-0 basis-1/2 flex-col border-t @min-[62rem]/pcap:basis-[42%] @min-[62rem]/pcap:border-t-0 @min-[62rem]/pcap:border-l">
            <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b bg-muted/40 py-1 pr-1.5 pl-3">
              <strong className="mr-auto truncate text-xs">{copy.raw} · {packet.method} {packet.cseq}</strong>
              {!focus && <Button type="button" size="xs" variant="outline" onClick={() => showLeg(packet)}>
                <GitCompareArrows aria-hidden="true" />{copy.callFlow}
              </Button>}
              <Button type="button" size="icon-sm" variant="ghost" aria-label={copy.close} title={copy.close} onClick={() => {
                messageButton.current?.focus();
                setSelected(undefined);
              }}><X aria-hidden="true" /></Button>
            </header>
            <SipSourceView key={selected} source={packet.raw} locale={locale} />
          </section>}
        </div>
      )}
    </section>
  );
}
