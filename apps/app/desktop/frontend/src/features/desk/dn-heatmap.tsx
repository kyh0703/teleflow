import { useEffect, useMemo, useState } from 'react';
import {
  AudioLines,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  PhoneIncoming,
  PhoneOutgoing,
  Search,
  TriangleAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { trafficKey, trafficStatus, type TrafficTrack } from '@/features/execution/lib/rtp-traffic';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { mediaIssue } from '@/features/phone/operator-health';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { DeskGroup, DeskLine, ShowTrace } from './live-desk-model';

const labels = {
  failed: ['통화 실패', 'Call failed'],
  rejected: ['등록 실패', 'Registration failed'],
  expired: ['등록 만료', 'Expired'],
  rtp: ['RTP 미수신', 'RTP missing'],
  connected: ['통화 중', 'In call'],
  ready: ['등록됨 · 대기', 'Registered · idle'],
  setup: ['발착신 중', 'Setting up'],
  held: ['보류', 'Held'],
  pending: ['등록 중', 'Registering'],
  removed: ['등록 해제', 'Unregistered'],
  unknown: ['미확인', 'Unobserved'],
  ended: ['종료', 'Ended'],
} as const;

type Status = keyof typeof labels;
const statuses = Object.keys(labels) as Status[];
const fault = (s: Status) => s === 'failed' || s === 'rejected' || s === 'expired' || s === 'rtp';
const colors: Record<Status, string> = {
  failed: 'text-destructive',
  rejected: 'text-destructive',
  expired: 'text-destructive',
  rtp: 'text-orange-700 dark:text-orange-300',
  connected: 'text-[var(--flow-success-text)]',
  ready: 'text-blue-700 dark:text-blue-300',
  setup: 'text-yellow-700 dark:text-yellow-300',
  held: 'text-violet-700 dark:text-violet-300',
  pending: 'text-yellow-700 dark:text-yellow-300',
  removed: 'text-muted-foreground',
  unknown: 'text-muted-foreground',
  ended: 'text-muted-foreground',
};

export function classify(line: DeskLine, track: TrafficTrack | undefined, running: boolean, now: number): Status {
  const { registration: reg, call } = line;
  if (reg?.status === 'failed') return 'rejected';
  if (reg?.status === 'expired' || (reg?.status === 'registered' && reg.expiresAt != null && reg.expiresAt <= now))
    return 'expired';
  if (call?.phase === 'failed') return 'failed';
  if (running && call?.phase === 'held') return 'held';
  if (
    track &&
    track.monitored &&
    track.warnRtp !== false &&
    track.media?.rxEnabled !== false &&
    (track.final || (call?.phase !== 'ended' && call?.phase !== 'cancelled'))
  ) {
    const status = trafficStatus(track, running);
    if (status === 'missingRx' || status === 'stalledRx' || (track.final && mediaIssue(track))) return 'rtp';
  }
  if (running && call) {
    if (call.phase === 'connected' || call.phase === 'media') return 'connected';
    if (['incoming', 'dialing', 'ringing', 'answered'].includes(call.phase)) return 'setup';
  }
  if (reg?.status === 'removed') return 'removed';
  if (running && reg?.status === 'pending') return 'pending';
  if (running && reg?.status === 'registered') return 'ready';
  return call ? 'ended' : 'unknown';
}

type Cell = { line: DeskLine; status: Status };
interface Props {
  lines: DeskLine[];
  tracks: Record<string, TrafficTrack>;
  running: boolean;
  now?: number;
  pools?: DeskGroup[];
  onTrace: ShowTrace;
}
const pageSize = 400;

export function DnHeatmap({ lines, tracks, running, now, pools, onTrace }: Props) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const label = (s: Status) => labels[s][ko ? 0 : 1];
  const [filter, setFilter] = useState<Status | 'issues' | 'all'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const query = search.trim();
  const [clock, setClock] = useState(Date.now);
  const { counts, issues, groups, total, last, current, nextExpiry } = useMemo(() => {
    const counts = new Map<Status, number>();
    const groups = new Map<string, Cell[]>();
    const at = now ?? Math.max(clock, Date.now());
    let nextExpiry = Infinity;
    let issues = 0;
    let total = 0;
    for (const line of lines) {
      const { call, registration } = line;
      const expiry = registration?.expiresAt;
      if (registration?.status === 'registered' && expiry != null && expiry > at) nextExpiry = Math.min(nextExpiry, expiry);
      const track = call && tracks[trafficKey(line.instanceId, call.callId)];
      const status = classify(line, track, running, at);
      counts.set(status, (counts.get(status) ?? 0) + 1);
      if (fault(status)) issues++;
      if (filter === 'issues' ? !fault(status) : filter !== 'all' && filter !== status) continue;
      if (query && !line.dn.includes(query) && !call?.peer?.includes(query)) continue;
      const rowPage = Math.floor(total++ / pageSize);
      if (rowPage !== page) continue;
      const group = groups.get(line.instanceId);
      if (group) group.push({ line, status });
      else groups.set(line.instanceId, [{ line, status }]);
    }
    const last = Math.max(0, Math.ceil(total / pageSize) - 1);
    return { counts, issues, groups, total, last, current: Math.min(page, last), nextExpiry };
  }, [lines, tracks, running, now, clock, filter, query, page]);
  if (current !== page) setPage(current);
  useEffect(() => {
    if (!running || now != null || !Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => setClock(Date.now()), Math.min(2147483647, Math.max(0, nextExpiry - Date.now())));
    return () => window.clearTimeout(timer);
  }, [nextExpiry, running, now, clock]);
  function select(value: typeof filter) {
    setFilter(value === filter ? 'all' : value);
    setPage(0);
  }
  const dense = lines.length > 100;
  return (
    <section aria-label={ko ? 'DN 히트맵' : 'DN heatmap'} className="operator-panel flex min-h-0 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-muted/20 px-4 py-3">
        <Button
          variant="outline"
          size="sm"
          className={cn(
            'rounded-lg text-xs aria-pressed:ring-1 aria-pressed:ring-current',
            issues > 0 && 'border-destructive/35 bg-destructive/5 text-destructive',
          )}
          aria-pressed={filter === 'issues'}
          onClick={() => select('issues')}
        >
          <TriangleAlert aria-hidden />
          {ko ? '이상 단말만' : 'Issues only'}
          <strong className="font-mono">{issues.toLocaleString(locale)}</strong>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-xs aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)]"
          aria-pressed={filter === 'all'}
          onClick={() => {
            select('all');
            setSearch('');
          }}
        >
          {ko ? '전체' : 'All'} {lines.length.toLocaleString(locale)}
        </Button>
        <div className="relative ml-auto w-52 max-w-full">
          <Search aria-hidden className="absolute top-2 left-2.5 size-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label={ko ? 'DN 또는 상대 번호' : 'DN or peer'}
            placeholder={ko ? 'DN 또는 상대 번호' : 'DN or peer'}
            className="h-8 pl-8 text-xs md:text-xs"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-b px-2.5 py-2">
        {statuses.map((s) =>
          !counts.has(s) && s !== filter ? null : (
            <Button
              key={s}
              type="button"
              variant="ghost"
              size="custom"
              aria-pressed={filter === s}
              onClick={() => select(s)}
              className={cn(
                'cursor-pointer gap-1.5 px-2 py-1 text-xs hover:bg-muted aria-pressed:bg-current/10 aria-pressed:ring-1',
                colors[s],
              )}
            >
              <span className="size-2.5 rounded-[3px] bg-current" />
              {label(s)}
              <strong className="font-mono">{(counts.get(s) ?? 0).toLocaleString(locale)}</strong>
            </Button>
          ),
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-auto p-4" key={`${current}:${filter}:${query}`}>
        {!total && (
          <p role="status" className="py-10 text-center text-sm text-muted-foreground">
            {filter === 'issues' && !issues
              ? ko
                ? '현재 감지된 이상이 없습니다.'
                : 'No current issues.'
              : ko
                ? '조건에 맞는 단말이 없습니다.'
                : 'No matching DNs.'}
          </p>
        )}
        {Array.from(groups, ([id, cells]) => {
          const pool = pools?.find((item) => item.id === id);
          const role = pool?.role ?? (id === 'caller' ? 'uac' : id === 'receiver' ? 'uas' : undefined);
          const name = pool?.label || (pool && role
            ? pool.startDn === pool.endDn ? pool.startDn : `${pool.startDn}–${pool.endDn}`
            : id);
          const Icon = role === 'uas' ? PhoneIncoming : PhoneOutgoing;
          return (
            <div key={id} className="space-y-2.5">
              <div className="flex items-center gap-2 text-[13px] font-semibold">
                {role && <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
                <span className="truncate">{role && `${role.toUpperCase()} · `}{redactSip(name)}</span>
                <span className="font-mono text-xs font-normal text-muted-foreground">
                  {cells.length.toLocaleString(locale)} DN
                </span>
                <span className="h-px flex-1 bg-border" />
              </div>
              <div
                className={cn(
                  'grid',
                  dense
                    ? 'grid-cols-[repeat(auto-fill,minmax(3.5rem,1fr))] gap-1'
                    : 'grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2',
                )}
              >
                {cells.map(({ line, status }) => {
                  const reg = status === 'expired' || status === 'rejected' || !line.call;
                  const callId = reg ? line.registration?.callId : line.call?.callId;
                  const code = reg ? line.registration?.code : status === 'failed' ? line.call?.errorCode : undefined;
                  const reason = label(status) + (code ? ` · ${code}` : '');
                  const dn = redactSip(line.dn);
                  const peer = line.call?.peer ? ` ↔ ${redactSip(line.call.peer)}` : '';
                  const caption = `DN ${dn} · ${reason}${peer}`;
                  const Problem = status === 'rtp' ? AudioLines : CircleAlert;
                  return (
                    <Button
                      type="button"
                      variant="ghost"
                      size="custom"
                      key={line.key}
                      title={caption}
                      aria-label={caption}
                      disabled={!callId}
                      onClick={() => callId && onTrace(callId, status === 'rtp', { instanceId: id, registration: reg })}
                      className={cn(
                        'relative min-w-0 flex-col gap-1 overflow-hidden rounded-lg border border-current/20 bg-current/10 px-1 font-mono font-semibold enabled:cursor-pointer enabled:hover:border-current enabled:hover:bg-current/20 disabled:pointer-events-auto disabled:opacity-100',
                        colors[status],
                        dense ? 'min-h-8 text-[11px]' : 'min-h-[4.75rem] text-base',
                        fault(status) && 'border-current/65 bg-current/15 ring-1 ring-inset ring-current/25',
                      )}
                    >
                      <span className="flex max-w-full items-center gap-1">
                        {fault(status) && <Problem aria-hidden className="size-3 shrink-0" />}
                        <span className="truncate">{dn}</span>
                      </span>
                      {(!dense || fault(status)) && (
                        <span className="max-w-full truncate font-sans text-[11px] font-medium">
                          {dense ? (code ?? label(status)) : reason}
                        </span>
                      )}
                    </Button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
        <span className="mr-auto">
          {ko
            ? '단말을 누르면 해당 SIP 흐름 또는 RTP 진단이 열립니다.'
            : 'Select a DN to inspect its SIP trace or RTP quality.'}
        </span>
        {last > 0 && (
          <>
            <Button
              size="icon-xs"
              variant="outline"
              aria-label={ko ? '이전' : 'Previous'}
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft />
            </Button>
            <span>
              {current + 1} / {last + 1}
            </span>
            <Button
              variant="outline"
              size="icon-xs"
              aria-label={ko ? '다음' : 'Next'}
              disabled={current === last}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight />
            </Button>
          </>
        )}
      </footer>
    </section>
  );
}
