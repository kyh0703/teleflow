import { useMemo, useState } from 'react';
import { AudioLines, ChevronDown, CircleAlert, Headphones, ListTree, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ConsoleLogEntry, matchesLog } from '@/features/execution/components/console-log-entry';
import { formatTime } from '@/features/execution/components/execution-timeline-model';
import { responseAdvice } from '@/features/execution/components/failure-findings';
import { RecordingPlayer } from '@/features/execution/components/recording-player';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { trafficKey, type TrafficTrack } from '@/features/execution/lib/rtp-traffic';
import type { ActionLog } from '@/features/execution/types/execution';
import { RunLogCallLink } from '@/features/logs/components/run-log-call-link';
import { mediaIssue } from '@/features/phone/operator-health';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { traceLimit, type DeskGroup, type ShowTrace } from './live-desk-model';
import type { LiveSnapshot } from './use-live-desk';

const kinds = { call: ['통화', 'Calls'], registration: ['등록', 'Registration'], system: ['기타', 'Other'] } as const;
export type Incident = {
  key: string;
  kind: keyof typeof kinds;
  instanceId: string;
  mediaFault?: boolean;
  hasQuality?: boolean;
  callId?: string;
  logs: ActionLog[];
  response?: ActionLog;
  track?: TrafficTrack;
  at: number;
};

type Evidence = ActionLog & { sipCallId?: string };
const time = (log: ActionLog) => log.sipMessage?.timestampMicros ?? log.timestamp * 1000;
export function groupIncidents(logs: Evidence[], tracks: Record<string, TrafficTrack>, quality?: LiveSnapshot['quality']) {
  const groups = new Map<string, Incident>();
  for (const log of logs) {
    const sip = log.sipMessage;
    const callId = sip?.callId || log.sipCallId || log.negotiatedAudio?.callId;
    const kind = sip?.method === 'REGISTER' ? 'registration' : callId ? 'call' : 'system';
    const key = callId ? `${kind}:${trafficKey(log.instanceId, callId)}` : `log:${log.id}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, kind, callId, instanceId: log.instanceId, logs: [], at: log.timestamp };
      if (kind === 'call' && callId)
        group.hasQuality = quality?.[`:${callId}`]?.some((point) => point.instanceId === log.instanceId);
      groups.set(key, group);
    }
    group.logs.push(log);
    group.at = Math.max(group.at, log.timestamp);
    if (sip?.responseCode && sip.responseCode >= 400 && (!group.response || time(log) < time(group.response)))
      group.response = log;
  }
  for (const id in tracks) {
    const track = tracks[id];
    const key = `call:${id}`;
    let group = groups.get(key);
    const fault = track.warnRtp !== false && (mediaIssue(track) || track.media?.unexpectedPT != null);
    if (!group) {
      if (!fault) continue;
      group = { key, kind: 'call', instanceId: track.instanceId, callId: track.sipCallId, logs: [], at: track.timestamp };
      groups.set(key, group);
    }
    group.track = track;
    group.mediaFault = fault;
  }
  const items = Array.from(groups.values());
  for (const item of items)
    if (item.logs.length > 1)
      item.logs.sort((a, b) => a.timestamp - b.timestamp || (a.sequence ?? 0) - (b.sequence ?? 0) || time(a) - time(b));
  return items.sort((a, b) => b.at - a.at || (b.logs.at(-1)?.sequence ?? 0) - (a.logs.at(-1)?.sequence ?? 0));
}

function route(item: Incident) {
  const first = item.response ?? item.logs[0];
  const sip = first?.sipMessage;
  const from = item.kind === 'registration' ? sip?.to || sip?.from : sip?.from;
  const peer = item.kind === 'call' && sip?.to ? ` → ${sip.to}` : '';
  return redactSip(
    `${from || first?.instanceLabel || item.track?.instanceLabel || first?.instanceId || item.track?.instanceId || '—'}${peer}`,
  );
}

function reason(item: Incident, ko: boolean) {
  const sip = item.response?.sipMessage;
  if (sip) return redactSip(`${sip.method ?? 'SIP'} · ${sip.responseCode} ${sip.reasonPhrase ?? ''}`.trim());
  if (item.track && item.mediaFault) return mediaReason(item.track, ko);
  return redactSip(item.logs[0].message);
}
function mediaReason(track: TrafficTrack, ko: boolean) {
  if (track.media?.unexpectedPT != null) return `RTP · PT ${track.media.unexpectedPT}`;
  return track.received ? (ko ? 'RTP 수신 중단' : 'RTP stalled') : ko ? 'RTP 미수신' : 'No inbound RTP';
}

export function EvidenceLinks({
  instanceId, callId, registration, track, hasQuality, onTrace,
}: {
  instanceId: string;
  callId: string;
  registration?: boolean;
  track?: TrafficTrack;
  hasQuality?: boolean;
  onTrace: ShowTrace;
}) {
  const ko = useI18n().locale === 'ko';
  const id = redactSip(callId);
  const recording = ko ? '녹취 듣기' : 'Listen to recording';
  const leg = registration ? { instanceId, registration } : { instanceId };
  return (
    <>
      <Button type="button" aria-label={`SIP · ${id}`} size="xs" variant="outline" onClick={() => onTrace(callId, false, leg)}>
        <ListTree aria-hidden />
        SIP
      </Button>
      {(track || hasQuality) && (
        <Button type="button" aria-label={`RTP · ${id}`} size="xs" variant="outline" onClick={() => onTrace(callId, true, leg)}>
          <AudioLines aria-hidden />
          RTP
        </Button>
      )}
      {track?.recording === 'ready' && track.recordingUrl && track.recordingStartedAt != null && (
        <Dialog>
          <DialogTrigger asChild>
            <Button type="button" size="xs" variant="outline" aria-label={`${recording} · ${id}`}>
              <Headphones aria-hidden />
              {ko ? '녹취' : 'Recording'}
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-xl">
            <DialogTitle>{recording}</DialogTitle>
            <DialogDescription className="font-mono text-xs wrap-anywhere">
              {redactSip(track.instanceLabel || instanceId)} · {id}
            </DialogDescription>
            <RecordingPlayer
              label={redactSip(track.instanceLabel || instanceId)}
              url={track.recordingUrl}
              startedAt={track.recordingStartedAt}
              markers={track.media?.markers}
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

type Props = { items: Incident[]; groups?: DeskGroup[]; runId?: string; onTrace: ShowTrace };
export function IncidentList({ items, groups, runId, onTrace }: Props) {
  const {
    locale,
    messages: { consoleInspector: copy },
  } = useI18n();
  const ko = locale === 'ko';
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(40);
  const query = search.trim().toLowerCase();
  const names = useMemo(() => {
    const labels = new Map<string, string>();
    for (const { id, role, label, startDn, endDn } of groups ?? []) {
      const range = startDn === endDn ? startDn : `${startDn}–${endDn}`;
      labels.set(id, redactSip(`${role?.toUpperCase() ?? 'DN'} ${range}${label ? ` · ${label}` : ''}`));
    }
    return labels;
  }, [groups]);
  const categories = new Map<string, number>();
  let calls = 0;
  const matched = items.filter((item) => {
    if (item.kind === 'call') calls++;
    const code = item.response?.sipMessage?.responseCode;
    const key = code
      ? `${item.response?.sipMessage?.method || 'SIP'} ${code}`
      : item.mediaFault
        ? 'RTP'
        : kinds[item.kind][ko ? 0 : 1];
    categories.set(key, (categories.get(key) ?? 0) + 1);
    if (item.mediaFault && code) categories.set('RTP', (categories.get('RTP') ?? 0) + 1);
    return (
      (filter === 'all' || filter === key || (filter === 'RTP' && item.mediaFault)) &&
      (!query ||
        names.get(item.instanceId)?.toLowerCase().includes(query) ||
        route(item).toLowerCase().includes(query) ||
        reason(item, ko).toLowerCase().includes(query) ||
        item.callId?.toLowerCase().includes(query) ||
        item.logs.some((log) => matchesLog(log, query)))
    );
  });
  if (filter !== 'all' && !categories.has(filter)) categories.set(filter, 0);
  const placeholder = ko ? 'DN, 응답 코드, Call-ID 검색' : 'Search DN, code or Call-ID';
  return (
    <section
      aria-label={ko ? '이상 감지 상세' : 'Incident details'}
      className="operator-panel @container/issues overflow-hidden"
    >
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
        <div className="mr-auto flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <CircleAlert aria-hidden className={cn('size-4', items.length ? 'text-destructive' : 'text-muted-foreground')} />
            {ko ? '이상 통화' : 'Affected calls'}
            <strong className="font-mono text-base">{calls}</strong>
          </h2>
          {items.length > calls && (
            <span className="font-medium">
              {ko ? '등록·기타' : 'Registration / other'} {items.length - calls}
            </span>
          )}
          <span className="text-xs text-muted-foreground">
            {ko ? `최근 이상 로그 ${traceLimit}건과 RTP 기준` : `Last ${traceLimit} issue logs and RTP`}
          </span>
        </div>
        <div className="relative w-64 max-w-full">
          <Search className="absolute top-2 left-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            aria-label={placeholder}
            placeholder={placeholder}
            value={search}
            className="h-8 pl-8 text-xs md:text-xs"
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(40);
            }}
          />
        </div>
      </header>
      {(items.length > 0 || filter !== 'all') && (
        <div className="flex flex-wrap gap-1.5 border-b bg-muted/30 px-4 py-2.5">
          {[['all', items.length] as const, ...categories].map(([key, n]) => (
            <Button
              key={key}
              size="xs"
              variant="ghost"
              className="h-7 rounded-lg border border-transparent text-muted-foreground aria-pressed:border-border aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
              aria-pressed={filter === key}
              onClick={() => {
                setFilter(key === filter ? 'all' : key);
                setLimit(40);
              }}
            >
              {key === 'all' ? (ko ? '전체' : 'All') : key}
              <span className="font-mono">{n}</span>
            </Button>
          ))}
        </div>
      )}
      {!matched.length && (
        <p role="status" className="py-10 text-center text-muted-foreground">
          {query || filter !== 'all' ? copy.noResults : ko ? '최근 감지된 이상이 없습니다.' : 'No recent issues.'}
        </p>
      )}
      <div className="divide-y">
        {matched.slice(0, limit).map((item) => (
          <IncidentRow key={item.key} item={item} group={names.get(item.instanceId)} runId={runId} onTrace={onTrace} />
        ))}
      </div>
      {matched.length > limit && (
        <div className="border-t p-2 text-center">
          <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 40)}>
            {ko ? '더 보기' : 'Show more'} · {matched.length - limit}
          </Button>
        </div>
      )}
    </section>
  );
}

function IncidentRow({ item, group, runId, onTrace }: { item: Incident; group?: string } & Pick<Props, 'runId' | 'onTrace'>) {
  const {
    locale,
    messages: { failureDiagnosis },
  } = useI18n();
  const ko = locale === 'ko';
  const [expanded, setExpanded] = useState(false);
  const { callId, logs, track, response } = item;
  const sip = response?.sipMessage;
  const hint = sip?.responseCode ? failureDiagnosis.advice[responseAdvice(sip.method ?? '', sip.responseCode)] : undefined;
  return (
    <article className="min-w-0" aria-label={group}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 hover:bg-muted/20">
        <time className="w-28 font-mono text-xs tabular-nums text-muted-foreground">
          {formatTime(response?.timestamp ?? logs[0]?.timestamp ?? item.at, sip?.timestampMicros)}
        </time>
        <div className="min-w-0 basis-40">
          {group && <p className="truncate text-xs text-muted-foreground" title={group}>{group}</p>}
          <p className="truncate font-mono text-sm font-semibold" title={route(item)}>{route(item)}</p>
        </div>
        <div className="min-w-0 flex-1 basis-52 space-y-1">
          <p className="break-words text-[13px] font-semibold text-destructive">{reason(item, ko)}</p>
          {track && item.mediaFault && sip && <p className="text-[var(--flow-event-ink)]">{mediaReason(track, ko)}</p>}
          {callId && (
            <p className="truncate font-mono text-[11px] text-muted-foreground" title={redactSip(callId)}>
              {redactSip(callId)}
            </p>
          )}
        </div>
        <div className="ml-auto flex flex-wrap gap-1.5">
          {callId && (
            <EvidenceLinks
              instanceId={item.instanceId}
              callId={callId}
              registration={item.kind === 'registration'}
              track={track}
              hasQuality={item.hasQuality}
              onTrace={onTrace}
            />
          )}
          <Button size="xs" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {ko ? '상세' : 'Details'} · {logs.length || 'RTP'}
            <ChevronDown aria-hidden className={expanded ? 'rotate-180' : ''} />
          </Button>
        </div>
      </div>
      {expanded && (
        <div className="border-t border-dashed bg-muted/25 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs leading-5">
            {hint && (
              <p className="font-medium">
                {hint.cause} {hint.next}
              </p>
            )}
            {track && (
              <span className="font-mono">
                RTP TX {track.sent} / RX {track.received}
              </span>
            )}
            <RunLogCallLink runId={runId} sipCallId={callId} />
          </div>
          {!!logs.length && (
            <ol className="@container/log mt-2 overflow-hidden rounded-lg border bg-card">
              {logs.map((log) => (
                <ConsoleLogEntry key={log.id} log={log} onOpenTimeline={log.sipMessage?.callId
                  ? id => onTrace(id, false, { instanceId: item.instanceId, registration: item.kind === 'registration' })
                  : undefined} />
              ))}
            </ol>
          )}
        </div>
      )}
    </article>
  );
}
