import { useId, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';

export const POOL_LOAD_EVENT = 'scenario:pool-load';
export const MAX_LOAD_SAMPLES = 120;

export interface PoolLoadSample {
  poolId: string;
  elapsedMs: number;
  targetCps: number;
  cps: number;
  started: number;
  active: number;
  peakActive: number;
  failed: number;
  final: boolean;
}

export interface PoolLoadEvent {
  runId: string;
  sample: PoolLoadSample;
}

interface PoolLoadMonitorProps {
  pools: { id: string; label: string }[];
  history: ReadonlyMap<string, PoolLoadSample[]>;
  running: boolean;
  title?: string;
}

export function PoolLoadMonitor({ history, pools, running, title }: PoolLoadMonitorProps) {
  const { locale, messages } = useI18n();
  const copy = messages.scenarioTest;
  const [selectedPool, setSelectedPool] = useState('');
  const poolSelectId = useId();
  const activePool = pools.find(({ id }) => id === selectedPool) ?? pools.find(({ id }) => history.has(id)) ?? pools[0];
  const samples = activePool ? history.get(activePool.id) : undefined;
  const latest = samples?.at(-1);
  return (
    <section aria-label={title ?? copy.liveLoad} className="@container grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title ?? copy.liveLoad}</h3>
        {pools.length > 1 && (
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor={poolSelectId}>{copy.pool}</label>
            <select id={poolSelectId} value={activePool?.id ?? ''} onChange={(e) => setSelectedPool(e.target.value)} className="max-w-48 rounded-md border border-border bg-card px-2 py-1">
              {pools.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
        )}
      </div>
      {!samples?.length || !latest ? <p className="text-xs text-muted-foreground">{copy.waitingForPool}</p> : (
        <>
          <div className="grid gap-2 @min-[36rem]:grid-cols-3">
            <LoadChart title={copy.measuredCps} value={latest.cps.toLocaleString(locale, { maximumFractionDigits: 1 })}
              detail={`${copy.targetCps} ${latest.targetCps}`} samples={samples} field="cps" target={latest.targetCps} />
            <LoadChart title={copy.activeSlots} value={String(latest.active)}
              detail={`${copy.peakSlots} ${latest.peakActive}`} samples={samples} field="active" />
            <LoadChart title={copy.failedRuns} value={String(latest.failed)}
              detail={`${copy.totalStarted} ${latest.started}`} samples={samples} field="failed" />
          </div>
          <p className="text-xs text-muted-foreground">{running && !latest.final ? copy.samplingLoad : copy.finalLoad}</p>
        </>
      )}
    </section>
  );
}

interface LoadChartProps {
  title: string;
  value: string;
  detail: string;
  samples: PoolLoadSample[];
  field: 'cps' | 'active' | 'failed';
  target?: number;
}

function LoadChart({ title, value, detail, samples, field, target }: LoadChartProps) {
  const first = samples[0].elapsedMs;
  const last = samples[samples.length - 1].elapsedMs;
  const span = Math.max(1, last - first);
  const top = Math.max(1, target ?? 0, ...samples.map((sample) => sample[field]));
  const x = (elapsed: number) => 5 + (elapsed - first) * 230 / span;
  const y = (reading: number) => 65 - reading * 57 / top;
  const points = samples.map((sample) => `${x(sample.elapsedMs)},${y(sample[field])}`).join(' ');
  const tail = samples[samples.length - 1];
  const titleID = useId();

  return (
    <figure className="min-w-0 rounded-md border border-border bg-card p-2.5 text-xs">
      <figcaption id={titleID} className="font-medium text-muted-foreground">{title}</figcaption>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      <svg viewBox="0 0 240 74" className="h-16 w-full text-primary" role="img" aria-labelledby={titleID}>
        <path d="M5 65H235 M5 37H235" stroke="currentColor" opacity="0.16" vectorEffect="non-scaling-stroke" />
        {target !== undefined && <line x1="5" x2="235" y1={y(target)} y2={y(target)} stroke="currentColor" opacity="0.55" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
        <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <circle cx={x(tail.elapsedMs)} cy={y(tail[field])} r="2.5" fill="currentColor" />
      </svg>
      <div className="flex justify-between text-muted-foreground tabular-nums"><span>{(first / 1000).toFixed(1)}s</span><span>{(last / 1000).toFixed(1)}s</span></div>
      <p className="mt-1 tabular-nums text-muted-foreground">{detail}</p>
    </figure>
  );
}
