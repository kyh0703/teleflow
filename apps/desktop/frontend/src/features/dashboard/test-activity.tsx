import { useState } from 'react';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import type { Dashboard } from '../../../bindings/teleflow/internal/app/execution/testhistory/models';

const series = [
  { key: 'passed', color: 'bg-[var(--flow-success)]' },
  { key: 'failed', color: 'bg-destructive' },
  { key: 'stopped', color: 'bg-muted-foreground/70' },
] as const;

export function TestMetrics({ data }: { data: Dashboard }) {
  const { messages: { workspace: copy }, locale } = useI18n();
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const percent = (n: number, total: number) => total ? `${number.format(100 * n / total)}%` : '—';
  const total = data.passed + data.failed;
  const metrics = [
    { label: copy.passRate, value: percent(data.passed, total),
      detail: formatMessage(copy.passedOf, { passed: number.format(data.passed), total: number.format(total) }) },
    { label: 'ASR', value: percent(data.answered, data.attempted),
      detail: formatMessage(copy.answered, { attempted: number.format(data.attempted), answered: number.format(data.answered) }) },
    { label: copy.worstP95, value: data.worstP95 == null ? '—' : `${number.format(data.worstP95)} ms`, detail: copy.latencyHint },
    { label: copy.lowestMos, value: data.lowestMos == null ? '—' : number.format(data.lowestMos), detail: copy.mosHint },
  ];
  return <section aria-label={copy.scope} className="@container/metrics min-w-0 px-4 py-3">
    <dl className="grid grid-cols-1 gap-3 tabular-nums @min-[16rem]/metrics:grid-cols-2 @min-[32rem]/metrics:grid-cols-4">
      {metrics.map(({ label, value, detail }) => <div key={label} className="min-w-0">
        <dt className="text-[13px] font-medium">{label}</dt>
        <dd className="my-0.5 text-xl font-semibold wrap-anywhere">{value}</dd>
        <dd className="text-xs text-pretty text-muted-foreground">{detail}</dd>
      </div>)}
    </dl>
  </section>;
}

export function TestActivity({ data }: { data: Dashboard }) {
  const { messages, locale } = useI18n();
  const copy = messages.workspace;
  const [inspected, setInspected] = useState<number>();
  const hourly = data.to - data.from === 86_400_000;
  const axis = new Intl.DateTimeFormat(locale, hourly ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { month: 'numeric', day: 'numeric' });
  const stamp = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const max = Math.max(1, ...data.buckets.map((b) => b.passed + b.failed + b.stopped));
  const ticks = max === 1 ? [1, 0] : [Math.ceil(max / 2) * 2, Math.ceil(max / 2), 0];
  const total = data.passed + data.failed + data.stopped;
  const labels = data.buckets.map((b, i) => formatMessage(copy.bucket, {
    time: `${stamp.format(b.start)} – ${stamp.format(data.buckets[i + 1]?.start ?? data.to)}`,
    passed: b.passed, failed: b.failed, stopped: b.stopped,
  }));
  return <figure className="@container/activity flex min-w-0 flex-col gap-2 border-t px-4 py-3">
    <figcaption className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="operator-section-title">{copy.activity} <span className="ml-1 text-xs font-normal text-muted-foreground">{hourly ? copy.hourly : copy.daily}</span></h3>
      <span className="text-xs tabular-nums text-muted-foreground">{formatMessage(copy.total, { count: total })}</span>
    </figcaption>
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {series.map(({ key, color }) => <span key={key} className="flex items-center gap-1.5"><span className={`size-2 rounded-sm ${color}`} />{messages.scenarioTest[key]} <b className="font-semibold text-foreground tabular-nums">{data[key]}</b></span>)}
    </div>
    <div className="relative mt-1.5 ml-10 min-h-20 flex-1">
      {ticks.map((tick, index) => <div key={tick} className="absolute inset-x-0 border-t border-dashed border-border" style={{ top: `${100 * index / (ticks.length - 1)}%` }}>
        <span className="absolute right-full mr-2 -translate-y-1/2 text-xs text-muted-foreground tabular-nums">{tick}</span>
      </div>)}
      <div className="absolute inset-0 flex" onMouseLeave={() => setInspected(undefined)}>
        {data.buckets.map((bucket, i) => <div key={bucket.start} aria-label={labels[i]} role="img" tabIndex={bucket.passed + bucket.failed + bucket.stopped ? 0 : -1}
          onMouseEnter={() => setInspected(i)} onFocus={() => setInspected(i)} onBlur={() => setInspected(undefined)}
          className="flex min-w-0 flex-1 flex-col-reverse items-center rounded-sm px-px hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring @min-[26rem]/activity:px-0.5">
          {series.map(({ key, color }) => bucket[key] > 0 && <div key={key} className={`w-full max-w-9 rounded-[2px] ${color}`} style={{ height: `${100 * bucket[key] / ticks[0]}%` }} />)}
        </div>)}
      </div>
      {inspected !== undefined && <div className="pointer-events-none absolute inset-x-0 -top-1 z-10 mx-auto w-fit max-w-full rounded-md border bg-popover px-2 py-1.5 text-xs tabular-nums text-popover-foreground">{labels[inspected]}</div>}
    </div>
    <div className="ml-10 flex justify-between text-xs tabular-nums text-muted-foreground">
      {[0, 1, 2, 3, 4].map((fraction) => <span key={fraction} className="even:hidden @min-[22rem]/activity:even:inline">{axis.format(data.from + (data.to - data.from) * fraction / 4)}</span>)}
    </div>
  </figure>;
}
