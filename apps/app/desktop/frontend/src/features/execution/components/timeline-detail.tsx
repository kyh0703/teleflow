import { ArrowLeftRight, Server } from 'lucide-react';
import { useId, useMemo, useState, type RefObject } from 'react';
import { portraits } from '@/assets/call/portraits';
import { Button } from '@/components/ui/button';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { redactSip } from '../lib/redact-sip';
import { codecNames } from './sip-codecs';
import { socketLabel, wireHint, wirePath } from '../lib/sip-wire';
import { useShallow } from 'zustand/react/shallow';
import { useExecutionStore } from '../store/execution-store';
import { trafficKey } from '../lib/rtp-traffic';
import { mediaPath, type MediaIndex } from '../lib/call-evidence';
import {
  formatTime, isAuthChallengeRow, resolveRowLaneIds, type TimelineGroup, type TimelineRow,
} from './execution-timeline-model';

interface TimelineDetailProps {
  group: TimelineGroup;
  fullFlow?: TimelineGroup;
  sources?: ReadonlyMap<number, number>;
  retransmissions?: ReadonlyMap<string, TimelineRow>;
  savedMedia?: MediaIndex;
  showResponseMethod: boolean;
  scrollContainerRef: RefObject<HTMLDivElement>;
  onScroll: () => void;
  selectedRowId: string | null;
  onSelectRow: (rowId: string) => void;
}

const ink = {
  request: 'var(--accent-text)',
  progress: 'var(--flow-phone-ink)',
  success: 'var(--flow-success-text)',
  notice: 'var(--flow-event-ink)',
  failure: 'var(--destructive)',
};

function signalTone(method: string | undefined, code: number, expected: boolean) {
  if (expected || method === 'CANCEL' && !code || code >= 300 && code < 400) return 'notice';
  if (code >= 400) return 'failure';
  if (code >= 200) return 'success';
  if (code >= 100) return 'progress';
  return 'request';
}

function interval(start: TimelineRow, end: TimelineRow, gap = false) {
  if (start.timestampMicros !== undefined && end.timestampMicros !== undefined) {
    const us = end.timestampMicros - start.timestampMicros;
    if (gap && us === 0) return '<1 µs';
    if (us < 1000) return `${us} µs`;
    return us < 1_000_000 ? `${(us / 1000).toFixed(3)} ms` : `${(us / 1_000_000).toFixed(6)} s`;
  }
  const ms = end.timestamp - start.timestamp;
  if (gap && ms === 0) return '<1 ms';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(3)} s`;
}

function displayLanes(group: TimelineGroup) {
  const { lanes } = group;
  if (group.kind !== 'pbx' || lanes.length !== 2 || group.dialogs?.length !== 1) return lanes;
  const invite = group.rows.find(({ log }) => {
    const detail = log.sipMessage;
    return detail?.method === 'INVITE' && !detail.responseCode && !detail.inDialog;
  })?.log.sipMessage;
  const remote = invite?.direction === 'sent' ? invite.to : invite?.from;
  if (!remote?.trim() || remote === lanes[0].label) return lanes;
  const peer = { id: '__unobserved__', kind: 'peer' as const, label: remote };
  return invite?.direction === 'sent' ? [...lanes, peer] : [peer, lanes[1], lanes[0]];
}

function socketLayout(group: TimelineGroup) {
  const addresses = new Map<string, string>();
  function observe(id: string | undefined, value: string | undefined) {
    if (!id || !value) return;
    const previous = addresses.get(id);
    addresses.set(id, previous === undefined || previous === value ? value : '');
  }
  let longest = 0;
  const paths = group.rows.map(row => {
    const sip = row.log.sipMessage!;
    const { fromLaneId, toLaneId } = resolveRowLaneIds(row, group.lanes);
    observe(fromLaneId, sip.sourceAddr);
    observe(toLaneId, sip.destinationAddr);
    const path = wirePath(sip);
    longest = Math.max(longest, path.length);
    const mediaKey = sip.callId && sip.method !== 'REGISTER' ? trafficKey(row.log.instanceId, sip.callId) : '';
    return { path, fromLaneId, toLaneId, mediaKey };
  });
  return { addresses, paths, longest };
}

const [alice, bob] = portraits;

export function TimelineDetail({ group, fullFlow, sources, retransmissions, savedMedia, showResponseMethod, scrollContainerRef, onScroll, selectedRowId, onSelectRow }: TimelineDetailProps) {
  const { messages: { consoleInspector: copy } } = useI18n();
  const markerId = useId();
  const [elapsed, setElapsed] = useState(false);
  const { rows } = group;
  const lanes = useMemo(() => displayLanes(group), [group]);
  const avatars = useMemo(() => {
    const participants = fullFlow && fullFlow !== group ? displayLanes(fullFlow) : lanes;
    const byId = new Map<string, string>();
    for (const lane of participants) {
      if (lane.kind !== 'pbx') byId.set(lane.id, portraits[byId.size % portraits.length]);
    }
    return lanes.map((lane, index) => {
      const known = byId.get(lane.id);
      if (known || lane.kind === 'pbx') return known;
      const match = participants.find(other => other.kind !== 'pbx' && other.label === lane.label);
      if (match) return byId.get(match.id);
      const opposite = byId.get(lanes[index === 0 ? lanes.length - 1 : 0].id);
      return opposite === alice ? bob : alice;
    });
  }, [fullFlow, group, lanes]);
  const { addresses, paths, longest } = useMemo(() => socketLayout(group), [group]);
  const mediaKeys = useMemo(() => new Set(paths.map(item => item.mediaKey).filter(Boolean)), [paths]);
  const mediaHints = useExecutionStore(useShallow(state => {
    const hints: Record<string, string> = {};
    for (const key of mediaKeys) {
      const media = (savedMedia ?? state.rtpTraffic)[key]?.media;
      if (media && (media.txAddr || media.rxAddr)) {
        hints[key] = `${copy.lastMedia}\nTX ${mediaPath(media, 'tx')}\nRX ${mediaPath(media, 'rx')}`;
      }
    }
    return hints;
  }));
  const rowHeight = longest ? 54 : 42;
  const timespan = rows.length ? interval(rows[0], rows[rows.length - 1]) : '0 ms';
  const showTime = elapsed ? copy.showClock : copy.showElapsed;
  const laneWidth = Math.max(204, longest * 6.5 + 22);
  const minWidth = 244 + laneWidth * Math.max(1, lanes.length - 1);
  const start = 16400 / minWidth;
  const space = (100 - start - 8000 / minWidth) / Math.max(1, lanes.length - 1);
  const position = (index: number, inset = 0) => `${start + index * space + inset * 100 / minWidth}%`;
  const height = rows.length * rowHeight + 8;

  return (
    <div ref={scrollContainerRef} onScroll={onScroll} data-testid="timeline-detail" className="min-h-0 min-w-0 flex-1 scroll-pt-[76px] overflow-auto overscroll-contain bg-background">
      <div className="mx-auto" style={{ minWidth, maxWidth: minWidth * 2.2 }}>
        <div className="sticky top-0 z-10 flex h-[76px] items-center border-b border-border bg-background">
          <Button type="button" variant="ghost" size="custom" aria-label={showTime} title={showTime} onClick={() => setElapsed(!elapsed)}
            className="ml-1 flex-col items-start gap-0.5 px-1.5 py-1 text-[11px] font-normal text-muted-foreground hover:bg-accent">
            <span className="flex items-center gap-1 font-medium">{elapsed ? copy.elapsed : copy.clock}<ArrowLeftRight className="size-3" aria-hidden="true" /></span>
            <span className="font-mono text-[10px] tabular-nums">{timespan}</span>
          </Button>
          {!!sources?.size && <small title={copy.hopHint} style={{ left: position(1, 30) }}
            className="absolute top-7 text-[10px] font-medium text-muted-foreground">Δ {copy.hopDelta}</small>}
          {lanes.map((lane, index) => {
            const name = redactSip(lane.label);
            const unobserved = lane.kind === 'peer' && group.kind === 'pbx';
            const address = socketLabel(addresses.get(lane.id));
            return <div key={lane.id} style={{ left: position(index) }}
              className="absolute flex max-w-36 -translate-x-1/2 flex-col items-center">
              {lane.kind === 'pbx'
                ? <Server className="my-2 size-6 text-muted-foreground" aria-hidden="true" />
                : <img src={avatars[index]} alt="" className={cn('size-10', unobserved && 'opacity-60')} />}
              <span title={name} className="max-w-full truncate text-[13px] leading-4 font-semibold tabular-nums">{name}</span>
              {unobserved && <small title={copy.missingLegHint} className="text-[10px] leading-3 text-muted-foreground">{copy.missingLeg}</small>}
              {address && <code title={address} className="max-w-full truncate text-[10px] leading-3 text-muted-foreground">{address}</code>}
            </div>;
          })}
        </div>
        <svg width="100%" height={height} className="block" aria-label={formatMessage(copy.signalCount, { count: rows.length })}>
          <defs>
            {Object.entries(ink).map(([tone, color]) => (
              <marker key={tone} id={`${markerId}-${tone}`} markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto" markerUnits="userSpaceOnUse">
                <path d="M0 0 L10 5 L0 10 L2 5 Z" fill={color} />
              </marker>
            ))}
          </defs>
          {lanes.map((lane, i) => <line key={lane.id} x1={position(i)} x2={position(i)} y1={0} y2={height}
            stroke="var(--muted-foreground)" strokeDasharray={lane.kind === 'pbx' ? undefined : '4 4'} opacity={0.45} />)}
          {rows.map((row, i) => {
            const detail = row.log.sipMessage!;
            const { path, fromLaneId, toLaneId } = paths[i];
            const direction = detail.direction === 'sent' ? 'TX' : 'RX';
            const original = retransmissions?.get(row.id);
            const from = lanes.findIndex((lane) => lane.id === fromLaneId);
            const to = lanes.findIndex((lane) => lane.id === toLaneId);
            if (from < 0 || to < 0) return null;
            const challenge = isAuthChallengeRow(rows, i);
            const code = detail.responseCode ?? 0;
            const tone = signalTone(detail.method, code, challenge || group.status === 'Cancelled' && code === 487);
            const color = ink[tone];
            const method = row.reInvite ? 're-INVITE' : detail.method;
            const label = redactSip((showResponseMethod || row.reInvite) && code && method && method !== 'CANCEL'
              ? `${row.label} (${method})` : row.label);
            const action = formatMessage(copy.showRaw, { message: label });
            const y = i * rowHeight + 24;
            const sign = from < to ? 1 : -1;
            const source = sources?.get(i);
            const delta = source === undefined ? undefined : interval(rows[source], row, true);
            const center = position((from + to) / 2);
            const descriptionId = `${markerId}-signal-${i}`;
            const route = `${redactSip(lanes[from].label)} → ${redactSip(lanes[to].label)}`;
            const codecs = codecNames(detail.audioCodecs);
            const note = codecs ? [redactSip(row.meta), `SDP: ${codecs}`].filter(Boolean).join(' · ') : redactSip(row.meta);
            const time = formatTime(row.timestamp, row.timestampMicros);
            const relative = `+${interval(rows[0], row)}`;
            return (
              <g key={row.id} role="button" tabIndex={0} aria-label={action} aria-pressed={selectedRowId === row.id}
                aria-describedby={descriptionId} className="group cursor-pointer focus-visible:outline-none"
                onClick={() => onSelectRow(row.id)}
                onKeyDown={(event) => {
                  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    event.stopPropagation();
                    const next = rows[i + (event.key === 'ArrowDown' ? 1 : -1)];
                    if (next) onSelectRow(next.id);
                  } else if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelectRow(row.id);
                  }
                }}>
                <title>{[`${time} (${relative})`, `${route} · ${label}`, wireHint(detail), note, mediaHints[paths[i].mediaKey],
                  original && `${copy.retransmission} +${interval(original, row)}`,
                  delta && `${copy.hopDelta}: ${delta}\n${copy.hopHint}`, copy.openRaw].filter(Boolean).join('\n')}</title>
                <desc id={descriptionId}>{challenge ? copy.challenge : route}</desc>
                <rect y={i * rowHeight + 1} width="100%" height={rowHeight - 2} rx={4}
                  className="fill-transparent group-hover:fill-accent/50 group-focus-visible:stroke-ring group-aria-pressed:fill-accent/80" />
                <text x="9" y={y - 4} className="fill-muted-foreground font-mono text-[11px] tabular-nums">{elapsed ? relative : time}</text>
                <text x="9" y={y + 11} className="font-mono text-[10px] font-semibold" fill={direction === 'TX' ? ink.request : ink.success}>
                  {direction} {socketLabel(detail.transport)}
                  {original && <tspan dx={6} className="fill-[var(--flow-event-ink)]">{copy.retransmission}</tspan>}
                </text>
                <line x1={position(from, sign * 4)} x2={position(to, -sign * 2)} y1={y} y2={y} stroke={color} strokeWidth={1.6} markerEnd={`url(#${markerId}-${tone})`} />
                {delta && <>
                  {source === i - 1 && <line x1={position(from)} x2={position(from)} y1={y - rowHeight + 4} y2={y - 4}
                    pointerEvents="none" stroke="var(--muted-foreground)" strokeWidth={2} />}
                  <text x={position(from, -sign * 12)} y={y - 6} textAnchor={sign > 0 ? 'end' : 'start'}
                    className="fill-muted-foreground font-mono text-[11px] tabular-nums">Δ {delta}</text>
                </>}
                <circle cx={position(from, sign * 4)} cy={y} r="2.5" fill="var(--background)" stroke={color} strokeWidth="1.5" />
                <text x={center} y={y - 7} fill={color} textAnchor="middle" className="font-mono text-xs font-semibold">
                  {label.length > 26 ? `${label.slice(0, 25)}…` : label}
                </text>
                {path && <text data-wire-path="" x={center} y={y + 13} textAnchor="middle" className="fill-foreground font-mono text-[10px] tabular-nums">{path}</text>}
                {note && <text x={center} y={y + (path ? 25 : 13)} textAnchor="middle" className="fill-muted-foreground text-[10px]">{note.length > 32 ? `${note.slice(0, 31)}…` : note}</text>}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
