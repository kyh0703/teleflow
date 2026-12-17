import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { PoolLoadMonitor, type PoolLoadSample } from '@/features/execution/components/pool-load-monitor';
import { useI18n } from '@/lib/i18n/provider';
import { logApi, type RTPPoint, type Run, type Series } from '../api';
import { openRunLog } from '../store/run-log-store';

export function RunLogMetrics({ run }: { run: Run }) {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const [series, setSeries] = useState<Series | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setSeries(null);
    void logApi.getSeries(run.id).then((value) => { if (active) setSeries(value); })
      .catch((cause) => { if (active) setError(String(cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [run.id, run.outcome, retry]);
  const history = useMemo(() => {
    const map = new Map<string, PoolLoadSample[]>();
    for (const row of series?.pool ?? []) {
      const point = row.telemetry ?? row;
      const samples = map.get(point.poolId);
      if (samples) samples.push(point); else map.set(point.poolId, [point]);
    }
    return map;
  }, [series]);
  const pools = useMemo(() => Array.from(history.keys(), (id) => ({ id, label: id })), [history]);
  const rtp = series?.rtp ?? [];
  const last = rtp.at(-1);
  const format = (value: number | null | undefined) => value == null ? '—' : value.toFixed(2);
  const minimum = rtp.reduce<number | null>((min, point) => point.minMos == null ? min : Math.min(min ?? point.minMos, point.minMos), null);
  return <div className="operator-surface min-h-0 flex-1 overflow-auto p-3">
    {loading && <p role="status" className="text-xs text-muted-foreground">{copy.loading}</p>}
    {error && <div role="alert" className="text-xs text-destructive">{error.includes('run log storage unavailable') ? copy.storageUnavailable : error}<Button size="sm" variant="ghost" onClick={() => setRetry((value) => value + 1)}>{copy.retry}</Button></div>}
    {series && !series.pool.length && !rtp.length && <p className="py-6 text-center text-xs text-muted-foreground">{copy.emptyMetrics}</p>}
    <div className="grid gap-4">
      {!!pools.length && <PoolLoadMonitor title={copy.poolLoad} pools={pools} history={history} running={false}
        onShowCall={sipCallId => openRunLog({ runId: run.id, sipCallId })} />}
      {last && <section className="grid gap-2">
        <h3 className="operator-section-title">{copy.latest}</h3>
        <RTPChart title={copy.rtpLoss} points={rtp} field="lossPercent" value={format(last.lossPercent)} />
        <RTPChart title={copy.rtpJitter} points={rtp} field="jitterMs" value={format(last.jitterMs)} />
        <RTPChart title={copy.rtpMos} points={rtp} field="mos" value={format(last.mos)} minimumLabel={copy.minimumMos} />
        <h3 className="operator-section-title mt-1">{copy.overall}</h3>
        <p className="text-xs tabular-nums text-muted-foreground">{copy.receivedPackets}: {rtp.reduce((sum, point) => sum + point.received, 0)} · {copy.lostPackets}: {rtp.reduce((sum, point) => sum + point.lost, 0)} · {copy.minimumMos}: {format(minimum)}</p>
      </section>}
    </div>
  </div>;
}

function RTPChart({ title, points, field, value, minimumLabel }: { title: string; points: RTPPoint[]; field: 'lossPercent' | 'jitterMs' | 'mos'; value: string; minimumLabel?: string }) {
  const { locale } = useI18n();
  const time = useMemo(() => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', second: '2-digit' }), [locale]);
  const first = points[0].at;
  const last = points.at(-1)!;
  const top = field === 'mos' ? 5 : Math.max(1, ...points.map((point) => point[field] ?? 0));
  const x = (at: number) => 5 + (at - first) * 230 / Math.max(1, last.at - first);
  const y = (reading: number) => 65 - reading * 57 / top;
  const path = (key: 'lossPercent' | 'jitterMs' | 'mos' | 'minMos') => {
    let drawing = false;
    return points.map((point) => {
      const reading = point[key];
      if (reading == null) { drawing = false; return ''; }
      const segment = `${drawing ? 'L' : 'M'}${x(point.at)},${y(reading)}`;
      drawing = true;
      return segment;
    }).join(' ');
  };
  return <figure className="operator-panel min-w-0 px-3 py-2 text-xs">
    <figcaption className="flex items-center justify-between gap-2 font-medium text-muted-foreground">
      {title}<span className="text-base font-semibold text-foreground tabular-nums">{value}</span>
    </figcaption>
    <svg viewBox="0 0 240 74" className="h-16 w-full text-primary" role="img" aria-label={title}>
      <title>{title}: {value}</title>
      <path d="M5 65H235 M5 37H235" stroke="currentColor" opacity="0.16" />
      <path d={path(field)} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      {points.map((point) => point[field] == null ? null : <circle key={point.at} cx={x(point.at)} cy={y(point[field]!)} r="2" fill="currentColor" />)}
      {minimumLabel && <path d={path('minMos')} fill="none" stroke="currentColor" strokeDasharray="4 3" opacity="0.6" vectorEffect="non-scaling-stroke" />}
    </svg>
    <div className="flex justify-between tabular-nums text-muted-foreground"><span>{time.format(first)}</span><span>{time.format(last.at)}</span></div>
    {minimumLabel && <p className="mt-1 text-muted-foreground">{minimumLabel}: {last.minMos == null ? '—' : last.minMos.toFixed(2)}</p>}
  </figure>;
}
