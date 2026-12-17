import { ArrowUpRight, AudioLines, Radio } from 'lucide-react';
import { useEffect, useMemo, useState, type PointerEvent } from 'react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { logApi, type CallRTPPoint } from '@/features/logs/api';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { redactSip } from '../lib/redact-sip';
import { useExecutionStore } from '../store/execution-store';
import { formatTime, type TimelineGroup, type TimelineRow } from './execution-timeline-model';

interface QualityProps {
  initialReceiver?: string;
  group: TimelineGroup;
  runId?: string;
  running: boolean;
  onSignal: (row: TimelineRow) => void;
}

export function CallRTPQuality({ group, runId, running, onSignal, initialReceiver }: QualityProps) {
  const { messages: { consoleInspector: { rtp: copy }, runLogs } } = useI18n();
  const live = useExecutionStore((state) => !runId || (running && state.logRunId === runId) ? state.rtpByCall[`:${group.id}`] : undefined);
  const [history, setHistory] = useState<CallRTPPoint[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState(initialReceiver ?? '');
  const lookup = live ? undefined : runId;
  useEffect(() => {
    if (!lookup) return;
    let active = true;
    setFailed(false);
    void logApi.getCallRTP(lookup, group.id).then((points) => {
      if (active) setHistory(points);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [lookup, group.id, retry, running]);

  const points = live ?? history;
  const receivers = useMemo(() => {
    const grouped = new Map<string, CallRTPPoint[]>();
    for (const point of points ?? []) {
      const track = grouped.get(point.instanceId);
      if (track) track.push(point);
      else grouped.set(point.instanceId, [point]);
    }
    return grouped;
  }, [points]);
  const receiver = receivers.has(selected) ? selected : points?.[0]?.instanceId;
  const track = receiver == null ? undefined : receivers.get(receiver);
  const label = (id: string) => redactSip(group.lanes.find((lane) => lane.id === id)?.label || id);

  return <section aria-label={copy.title} className="@container/quality min-h-0 flex-1 overflow-auto overscroll-contain bg-background p-3 text-xs @min-[46rem]/trace:p-5">
    {lookup && failed ? <div role="alert" className="flex flex-wrap items-center justify-center gap-2 p-4 text-destructive">
      {copy.failed}<Button type="button" variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>{runLogs.retry}</Button>
    </div> : !track ? <div role="status" className="mx-auto flex h-full min-h-32 max-w-sm flex-col items-center justify-center gap-2 text-center">
      <AudioLines aria-hidden="true" className="size-6 text-[var(--accent-text)]" />
      <p className="font-medium">{lookup && !history ? runLogs.loading : running ? copy.waiting : copy.empty}</p>
      {(!lookup || history) && <p className="text-muted-foreground">{copy.setup}</p>}
    </div> : <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 font-medium text-muted-foreground"><AudioLines aria-hidden="true" className="size-4 text-[var(--accent-text)]" />{copy.receiver}</span>
        {receivers.size > 1 ? <SelectField aria-label={copy.receiver} size="sm" className="min-w-0 max-w-full flex-1 bg-card px-2 text-xs font-semibold" value={receiver} onValueChange={setSelected}>
          {Array.from(receivers.keys(), (id) => <SelectOption key={id} value={id}>{label(id)}</SelectOption>)}
        </SelectField> : <span className="min-w-0 truncate font-semibold">{label(track[0].instanceId)}</span>}
        {running && !track.at(-1)?.final && <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-[var(--flow-success-bg)] px-2 py-1 text-[var(--flow-success-text)]"><Radio aria-hidden="true" className="size-3.5" />{copy.live}</span>}
      </div>
      <QualityTrack key={receiver} points={track} rows={group.rows} onSignal={onSignal} />
    </>}
  </section>;
}

function QualityTrack({ points, rows, onSignal }: { points: CallRTPPoint[]; rows: TimelineRow[]; onSignal: QualityProps['onSignal'] }) {
  const { locale, messages: { consoleInspector: { rtp: copy }, runLogs } } = useI18n();
  const [pinnedAt, setPinnedAt] = useState<number | null>(null);
  const [hoverAt, setHoverAt] = useState<number | null>(null);
  const first = points[0].at;
  const last = points[points.length - 1].at;
  const selectedAt = hoverAt ?? pinnedAt;
  const index = selectedAt == null ? points.length - 1 : nearest(points, selectedAt);
  const current = points[index];
  const signal = rows.findLast((row) => row.timestamp <= current.at);
  const traces = useMemo(() => ({
    lossPercent: metricTrace(points, 'lossPercent'),
    jitterMs: metricTrace(points, 'jitterMs'),
    mos: metricTrace(points, 'mos'),
  }), [points]);
  const cursor = x(current.at, first, last);
  const metrics = [
    { field: 'lossPercent', title: copy.loss, unit: '%', aria: runLogs.rtpLoss, color: 'var(--flow-event-ink)' },
    { field: 'jitterMs', title: copy.jitter, unit: 'ms', aria: runLogs.rtpJitter, color: 'var(--accent-text)' },
    { field: 'mos', title: copy.mos, unit: '', aria: runLogs.rtpMos, color: 'var(--flow-success-text)' },
  ] as const;
  const position = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const at = first + (last - first) * (event.clientX - rect.left) / rect.width;
    return points[nearest(points, at)].at;
  };

  return <div className="grid gap-3">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground tabular-nums">
      <time className="font-mono text-[13px] font-semibold text-foreground">{formatTime(current.at)}</time>
      <span>{runLogs.receivedPackets} <strong className="text-foreground">{current.received.toLocaleString(locale)}</strong></span>
      <span>{runLogs.lostPackets} <strong className="text-foreground">{current.lost.toLocaleString(locale)}</strong></span>
      {current.startedAt > 0 && <span className="ml-auto">{copy.window} +{((current.at - current.startedAt) / 1000).toFixed(2)} s</span>}
    </div>
    {!current.received && <p className="rounded-md bg-[var(--flow-event)] px-3 py-2 text-[var(--flow-event-ink)]">{copy.silence}</p>}
    <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      {metrics.map(({ field, title, aria, unit, color }) => {
        const value = current[field];
        const { path, dots, worst, top } = traces[field];
        return <figure key={field} className="grid min-w-0 items-center gap-2 p-3 @min-[22rem]/quality:grid-cols-[6.5rem_1fr]">
          <figcaption className="flex items-center justify-between gap-1 @min-[22rem]/quality:grid @min-[22rem]/quality:justify-start">
            <span className="text-xs font-medium text-muted-foreground">{title}</span>
            <span style={{ color }} className="flex items-baseline gap-1 font-semibold tabular-nums">
              <span className="text-xl tracking-tight">{value == null ? '—' : value.toFixed(2)}</span>{value != null && unit}
            </span>
            {worst && <Button type="button" variant="link" size="custom" aria-label={copy.worst[field]} title={`${copy.worst[field]} · ${formatTime(worst.at)}`}
              onClick={() => { setHoverAt(null); setPinnedAt(worst.at); }}
              className="w-fit rounded-sm text-[11px] text-muted-foreground tabular-nums underline decoration-dotted hover:text-foreground">
              {field === 'mos' ? copy.low : copy.peak} {worst[field]!.toFixed(2)}
            </Button>}
          </figcaption>
          <div className="relative mr-1 ml-8 min-w-0" style={{ color }}>
            {worst && <span aria-hidden="true" className="absolute inset-y-0 right-full mr-2 flex flex-col justify-between font-mono text-[10px] text-muted-foreground"><span>{top}</span><span>0</span></span>}
            <svg className="block h-[4.5rem] w-full cursor-crosshair touch-pan-y overflow-visible" viewBox="0 0 500 80" preserveAspectRatio="none" role="img" aria-label={aria}
              onPointerMove={(event) => setHoverAt(position(event))} onPointerLeave={() => setHoverAt(null)}
              onPointerDown={(event) => setPinnedAt(position(event))} onPointerCancel={() => setHoverAt(null)}>
              <path d="M0 6H500 M0 40H500 M0 74H500" stroke="var(--border)" strokeDasharray="3 4" fill="none" />
              <g stroke="currentColor" strokeLinecap="round" fill="none">
                <path d={path} strokeWidth="2" vectorEffect="non-scaling-stroke" />
                <path d={dots} strokeWidth={points.length > 60 ? 2 : 4.5} vectorEffect="non-scaling-stroke" />
              </g>
              <path d={`M${cursor} 0V80`} stroke="currentColor" strokeOpacity=".55" vectorEffect="non-scaling-stroke" />
            </svg>
            {value != null && <span aria-hidden="true" className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-current ring-1 ring-current"
              style={{ left: `${cursor / 5}%`, top: `${y(value, top) * 1.25}%` }} />}
          </div>
        </figure>;
      })}
    </div>
    {points.length > 1 && <div className="grid gap-1">
      <Slider aria-label={copy.sample} aria-valuetext={formatTime(current.at)} className="cursor-pointer"
        min={0} max={points.length - 1} step={1} value={index} onValueChange={value => { setHoverAt(null); setPinnedAt(points[value].at); }} />
      <div className="flex justify-between text-[10px] text-muted-foreground tabular-nums"><span>{formatTime(first)}</span><span>{formatTime(last)}</span></div>
    </div>}
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {signal && <Button type="button" size="sm" variant="outline" className="max-w-full text-xs" onClick={() => onSignal(signal)}>
        <span className="truncate">{formatMessage(copy.previous, { label: redactSip(signal.label) })}</span><ArrowUpRight aria-hidden="true" />
      </Button>}
      {pinnedAt !== null && <Button type="button" size="sm" variant="ghost" className="ml-auto text-xs" onClick={() => setPinnedAt(null)}>{runLogs.latest}</Button>}
    </div>
    <p className="text-[11px] leading-5 text-muted-foreground">{copy.hint} {copy.missing}</p>
  </div>;
}

function nearest(points: CallRTPPoint[], at: number) {
  let index = 0;
  for (let i = 1; i < points.length; i++) {
    if (Math.abs(points[i].at - at) <= Math.abs(points[index].at - at)) index = i;
  }
  return index;
}

function x(at: number, first: number, last: number) {
  return last === first ? 250 : 500 * (at - first) / (last - first);
}

function y(value: number, top: number) {
  return 74 - 68 * value / top;
}

function metricTrace(points: CallRTPPoint[], field: 'jitterMs' | 'lossPercent' | 'mos') {
  const first = points[0].at;
  const last = points[points.length - 1].at;
  let worst: CallRTPPoint | undefined;
  for (const point of points) {
    const reading = point[field];
    if (reading != null && (!worst || (field === 'mos' ? reading < worst[field]! : reading > worst[field]!))) worst = point;
  }
  const top = field === 'mos' ? 5 : Math.max(1, Math.ceil(worst?.[field] ?? 0));
  let path = '';
  let dots = '';
  let previous: CallRTPPoint | undefined;
  for (const point of points) {
    const value = point[field];
    if (value == null) {
      previous = undefined;
      continue;
    }
    const xy = `${x(point.at, first, last)},${y(value, top)}`;
    const connected = previous && !previous.final && point.startedAt > 0 && point.startedAt === previous.startedAt && point.at - previous.at < 750;
    path += `${connected ? 'L' : 'M'}${xy}`;
    dots += `M${xy}h0.01`;
    previous = point;
  }
  return { path, dots, top, worst };
}
