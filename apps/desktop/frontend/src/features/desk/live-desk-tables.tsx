import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, ListTree, Logs, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatTime } from '@/features/execution/components/execution-timeline-model';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { trafficKey, trafficStatus, type TrafficTrack } from '@/features/execution/lib/rtp-traffic';
import type { CallRTPPoint } from '@/features/logs/api';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { callBoardMessages } from '@/features/monitor/call-board-messages';
import { mediaIssue } from '@/features/phone/operator-health';
import { registrationMessages } from '@/features/phone/registration-messages';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { DeskCall, DeskLine, ShowTrace } from './live-desk-model';
import type { LiveSnapshot } from './use-live-desk';

const success = 'text-[var(--flow-success-text)]';
const accent = 'text-[var(--accent-text)]';
const pageSize = 40;

interface ViewProps {
  state: LiveSnapshot;
  running: boolean;
  onTrace: ShowTrace;
}

function Records<T>({
  title,
  columns,
  rows,
  matches,
  renderRow,
  empty,
  hint,
  filters,
}: {
  title: string;
  columns: string[];
  rows: T[];
  matches: (item: T, query: string, filter: string) => boolean;
  renderRow: (item: T) => ReactNode;
  empty: string;
  hint: string;
  filters?: [string, string][];
}) {
  const {
    locale,
    messages: { consoleInspector: copy },
  } = useI18n();
  const text = callBoardMessages[locale];
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const query = search.trim().toLowerCase();
  const filtered = filter || query ? rows.filter((row) => matches(row, query, filter)) : rows;
  const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const current = Math.min(page, last);
  const start = current * pageSize;
  const visible = last ? filtered.slice(start, start + pageSize) : filtered;
  return (
    <section className="operator-panel flex min-h-0 flex-col overflow-hidden" aria-label={title}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
        <h2 className="operator-section-title mr-auto">{title}</h2>
        <div className="relative min-w-32 flex-1 basis-44 @min-[44rem]/desk:max-w-64">
          <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input
            className="h-8 pl-8 text-xs shadow-none md:text-xs"
            type="search"
            aria-label={text.search}
            placeholder={text.search}
            spellCheck={false}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </div>
        {filters && (
          <SelectField
            aria-label={text.status}
            className="w-auto max-w-48 bg-card px-2 text-xs shadow-none"
            size="sm"
            value={filter}
            onValueChange={(value) => {
              setFilter(value);
              setPage(0);
            }}
          >
            <SelectOption value="">{text.allStatuses}</SelectOption>
            {filters.map(([key, label]) => (
              <SelectOption key={key} value={key}>
                {label}
              </SelectOption>
            ))}
          </SelectField>
        )}
        <div className="flex shrink-0 items-center gap-1 font-mono text-xs text-muted-foreground">
          {last > 0 && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={locale === 'ko' ? '이전 페이지' : 'Previous page'}
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft aria-hidden />
            </Button>
          )}
          {last > 0 && `${start + 1}–${start + visible.length} / `}
          {filtered.length.toLocaleString(locale)}
          {last > 0 && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={locale === 'ko' ? '다음 페이지' : 'Next page'}
              disabled={current === last}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight aria-hidden />
            </Button>
          )}
        </div>
      </div>
      <p className="px-3 pb-2.5 text-xs leading-5 text-muted-foreground">{hint}</p>
      {!visible.length ? (
        <p role="status" className="border-t px-4 py-12 text-center text-muted-foreground">
          {rows.length ? copy.noResults : empty}
        </p>
      ) : (
        <div
          key={current}
          className="min-h-0 flex-1 border-t [&>[data-slot=table-container]]:h-full [&>[data-slot=table-container]]:overflow-auto"
        >
          <Table
            aria-label={title}
            className="text-xs whitespace-nowrap tabular-nums [&_td]:py-1.5 [&_th]:h-8 [&_th]:text-muted-foreground"
          >
            <TableHeader className="sticky top-0 z-10 bg-muted">
              <TableRow>
                {columns.map((label) => (
                  <TableHead key={label} scope="col">
                    {label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>{visible.map(renderRow)}</TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

function TraceButton({
  callId,
  instanceId,
  registration,
  onTrace,
  children,
  title,
}: {
  callId?: string;
  instanceId: string;
  registration?: boolean;
  onTrace: ShowTrace;
  children: ReactNode;
  title?: string;
}) {
  const {
    messages: { consoleInspector },
  } = useI18n();
  if (!callId) return <>{children}</>;
  const label = title || formatMessage(consoleInspector.timelineLink, { callId: redactSip(callId) });
  return (
    <Button
      type="button"
      size="xs"
      variant="link"
      className="max-w-52 justify-start gap-1 px-0 font-mono has-[>svg]:px-0"
      title={label}
      aria-label={label}
      onClick={() => onTrace(callId, false, { instanceId, registration })}
    >
      <span className="truncate">{children}</span>
      <ArrowUpRight aria-hidden />
    </Button>
  );
}

function LogButton({ runId, callId, dn }: { runId?: string; callId?: string; dn: string }) {
  const { locale } = useI18n();
  if (!runId || !callId) return <>—</>;
  const label = formatMessage(callBoardMessages[locale].logs, { dn: redactSip(dn) });
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      title={label}
      aria-label={label}
      onClick={() => openRunLog({ runId, sipCallId: callId })}
    >
      <Logs aria-hidden />
    </Button>
  );
}

function CallStatus({ call, running }: { call?: DeskCall; running: boolean }) {
  const { locale } = useI18n();
  if (!call) return <>—</>;
  const { phase } = call;
  return (
    <span
      className={cn(
        'font-medium',
        phase === 'failed'
          ? 'text-destructive'
          : !running || phase === 'ended'
            ? 'text-muted-foreground'
            : phase === 'connected'
              ? success
              : accent,
      )}
    >
      {callBoardMessages[locale][phase]}
      {call.errorCode && ` · ${call.errorCode}`}
    </span>
  );
}

function contains(value: string | undefined, query: string) {
  return !!value && redactSip(value).toLowerCase().includes(query);
}

function matchesCall(call: DeskCall, query: string) {
  return (
    contains(call.dn, query) || contains(call.peer, query) || contains(call.callId, query) || contains(call.endpoint, query)
  );
}

export function DnTable({ state, running, onTrace }: ViewProps) {
  const {
    locale,
    messages: { monitor, consoleInspector },
  } = useI18n();
  const copy = callBoardMessages[locale];
  const reg = registrationMessages[locale];
  const now = state.finishedAt ?? Date.now();
  function status({ registration }: DeskLine) {
    if (registration?.status === 'registered' && registration.expiresAt != null && registration.expiresAt <= now)
      return 'expired';
    return registration?.status ?? 'unknown';
  }
  return (
    <Records
      title={locale === 'ko' ? 'DN별 등록 및 통화 상태' : 'DN registration and calls'}
      rows={state.lines}
      empty={running ? copy.waiting : monitor.noSip}
      hint={
        locale === 'ko'
          ? '등록과 통화는 DN별 마지막 관측값입니다. DN이나 REGISTER 상태를 선택하면 해당 SIP 흐름을 볼 수 있습니다.'
          : 'Last registration and call observed per DN. Select the DN or REGISTER status to inspect its SIP ladder.'
      }
      columns={['DN', 'REGISTER', 'PBX', copy.peer, copy.status, 'Call-ID', monitor.logs]}
      filters={[
        ['registered', reg.registered],
        ['pending', reg.pending],
        ['failed', reg.failed],
        ['removed', reg.removed],
        ['expired', reg.expired],
        ['unknown', reg.unknown],
        ['calling', copy.inCall],
        ['problem', copy.failed],
      ]}
      matches={(line, query, filter) => {
        if (
          filter === 'calling'
            ? !running || line.call?.phase !== 'connected'
            : filter === 'problem'
              ? line.call?.phase !== 'failed'
              : filter && status(line) !== filter
        )
          return false;
        return (
          !query ||
          contains(line.dn, query) ||
          contains(line.registration?.endpoint, query) ||
          contains(line.registration?.callId, query) ||
          (!!line.call && matchesCall(line.call, query))
        );
      }}
      renderRow={(line) => {
        const { call, registration } = line;
        const code = registration?.code;
        const phase = status(line);
        const id = call?.callId || registration?.callId;
        const dn = redactSip(line.dn);
        const endpoint = redactSip(call?.endpoint || registration?.endpoint || '—');
        return (
          <TableRow key={line.key}>
            <TableCell className="sticky left-0 bg-card font-mono font-semibold">
              <TraceButton callId={id} instanceId={line.instanceId} registration={!call} onTrace={onTrace} title={formatMessage(copy.inspect, { dn })}>
                {dn}
              </TraceButton>
            </TableCell>
            <TableCell>
              <TraceButton callId={registration?.callId} instanceId={line.instanceId} registration onTrace={onTrace} title={`REGISTER · ${dn}`}>
                <span
                  className={cn(
                    'font-sans',
                    phase === 'registered'
                      ? success
                      : phase === 'failed' || phase === 'expired'
                        ? 'text-destructive'
                        : 'text-muted-foreground',
                  )}
                >
                  {phase === 'pending' && (code === 401 || code === 407) ? consoleInspector.challenge : reg[phase]}
                  {code && ` · ${code}`}
                </span>
              </TraceButton>
            </TableCell>
            <TableCell className="max-w-52 truncate font-mono text-muted-foreground" title={endpoint}>
              {endpoint}
            </TableCell>
            <TableCell className="max-w-36 truncate font-mono">{redactSip(call?.peer || '—')}</TableCell>
            <TableCell>
              <CallStatus call={call} running={running} />
            </TableCell>
            <TableCell>
              <TraceButton callId={call?.callId} instanceId={line.instanceId} onTrace={onTrace}>
                {redactSip(call?.callId || '—')}
              </TraceButton>
            </TableCell>
            <TableCell>
              <LogButton runId={state.logRunId} callId={id} dn={dn} />
            </TableCell>
          </TableRow>
        );
      }}
    />
  );
}

export function CallsTable({ state, running, onTrace }: ViewProps) {
  const {
    locale,
    messages: { consoleInspector, monitor },
  } = useI18n();
  const copy = callBoardMessages[locale];
  const rows = useMemo(() => Array.from(state.observed.values()).reverse(), [state.observed]);
  return (
    <Records
      title={locale === 'ko' ? '최근 통화 구간' : 'Recent call legs'}
      rows={rows}
      empty={running ? copy.waiting : monitor.noSip}
      hint={monitor.scope}
      columns={[consoleInspector.clock, 'DN', copy.peer, 'PBX', copy.status, 'Call-ID', monitor.logs]}
      matches={(call, query) => matchesCall(call, query)}
      renderRow={(call) => {
        const dn = redactSip(call.dn || '—');
        const Direction = call.invite?.direction === 'sent' ? ArrowUpRight : ArrowDownLeft;
        return (
          <TableRow key={trafficKey(call.instanceId, call.callId)}>
            <TableCell className="font-mono text-muted-foreground">{formatTime(call.at)}</TableCell>
            <TableCell className="font-mono font-semibold">{dn}</TableCell>
            <TableCell>
              <span className="flex items-center gap-1 font-mono">
                {call.invite && (
                  <Direction
                    className={`size-3.5 ${accent}`}
                    aria-label={call.invite.direction === 'sent' ? copy.active : copy.incoming}
                  />
                )}
                {redactSip(call.peer || '—')}
              </span>
            </TableCell>
            <TableCell className="max-w-48 truncate font-mono text-muted-foreground">
              {redactSip(call.endpoint || '—')}
            </TableCell>
            <TableCell>
              <CallStatus call={call} running={running} />
            </TableCell>
            <TableCell>
              <TraceButton callId={call.callId} instanceId={call.instanceId} onTrace={onTrace}>
                {redactSip(call.callId)}
              </TraceButton>
            </TableCell>
            <TableCell>
              <LogButton runId={state.logRunId} callId={call.callId} dn={dn} />
            </TableCell>
          </TableRow>
        );
      }}
    />
  );
}

type Leg = { key: string; callId: string; instanceId: string; track?: TrafficTrack; point?: CallRTPPoint };

function mediaRows(tracks: LiveSnapshot['tracks'], quality: LiveSnapshot['quality']) {
  const legs = new Map<string, Leg>();
  for (const [key, track] of Object.entries(tracks))
    legs.set(key, { key, instanceId: track.instanceId, callId: track.sipCallId, track });
  const receivers = new Set<string>();
  for (const [id, points] of Object.entries(quality)) {
    const callId = id.slice(1);
    receivers.clear();
    for (let i = points.length - 1; i >= 0; i--) {
      const point = points[i];
      const { instanceId } = point;
      if (receivers.has(instanceId)) continue;
      receivers.add(instanceId);
      const key = trafficKey(instanceId, callId);
      const leg = legs.get(key);
      if (leg) leg.point = point;
      else legs.set(key, { key, instanceId, callId, point });
    }
  }
  return Array.from(legs.values()).reverse();
}

export function MediaTable({ state, running, onTrace }: ViewProps) {
  const {
    locale,
    messages: {
      consoleInspector: { rtp },
    },
  } = useI18n();
  const copy = callBoardMessages[locale];
  const rows = useMemo(() => mediaRows(state.tracks, state.quality), [state.tracks, state.quality]);
  const label = (leg: Leg) => state.observed.get(leg.key)?.dn || leg.track?.instanceLabel || leg.instanceId;
  return (
    <Records
      title={rtp.packets}
      rows={rows}
      empty={`${running ? rtp.waiting : rtp.empty} ${rtp.setup}`}
      hint={`${rtp.trafficHint} ${rtp.missing}`}
      columns={[rtp.receiver, copy.status, 'TX', 'RX', rtp.loss, rtp.jitter, rtp.mos, 'Call-ID', rtp.title]}
      matches={(leg, query) =>
        contains(label(leg), query) || contains(leg.callId, query) || contains(state.observed.get(leg.key)?.peer, query)
      }
      renderRow={(leg) => {
        const { track, point, callId } = leg;
        const status = track && trafficStatus(track, running);
        const issue = track && mediaIssue(track);
        const warning =
          track?.warnRtp !== false &&
          (issue || status === 'missingRx' || status === 'stalledRx' || track?.media?.unexpectedPT != null);
        const rx = track && (track.monitored || track.received) ? track.received : point?.received;
        return (
          <TableRow key={leg.key} className="font-mono">
            <TableCell className="max-w-40 truncate font-semibold">{redactSip(label(leg))}</TableCell>
            <TableCell
              className={cn(
                'font-sans font-medium',
                warning ? 'text-destructive' : status === 'both' ? success : 'text-muted-foreground',
              )}
            >
              {issue && track.final ? rtp.txOnly : status ? rtp[status] : copy.media}
              {track?.media?.unexpectedPT != null && ` · PT ${track.media.unexpectedPT} !`}
            </TableCell>
            <TableCell>{track?.sent.toLocaleString(locale) ?? '—'}</TableCell>
            <TableCell title={!track && point ? rtp.window : undefined}>{rx?.toLocaleString(locale) ?? '—'}</TableCell>
            <TableCell>{point?.lossPercent == null ? '—' : `${point.lossPercent.toFixed(2)}%`}</TableCell>
            <TableCell>{point?.jitterMs == null ? '—' : `${point.jitterMs.toFixed(2)} ms`}</TableCell>
            <TableCell>{point?.mos?.toFixed(2) ?? '—'}</TableCell>
            <TableCell>
              <TraceButton callId={callId} instanceId={leg.instanceId} onTrace={onTrace}>
                {redactSip(callId)}
              </TraceButton>
            </TableCell>
            <TableCell>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={formatMessage(rtp.open, { id: redactSip(callId) })}
                onClick={() => onTrace(callId, true, { instanceId: leg.instanceId })}
              >
                <ListTree aria-hidden />
              </Button>
            </TableCell>
          </TableRow>
        );
      }}
    />
  );
}
