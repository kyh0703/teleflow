import { memo, useId, useMemo, useState, type PointerEvent } from 'react';
import { ArrowUpRight, Cpu, History, Radio, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { Slider } from '@/components/ui/slider';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { redactSip } from '../lib/redact-sip';
import { poolLoadCopy } from './pool-load-messages';
import type { PoolLoadSample } from './pool-load-monitor';

type Field = keyof typeof poolLoadCopy.en.labels;
const rates = ['inviteCps', 'cps', 'answerCps', 'targetCps'] as const;
const occupancy = ['active', 'connected', 'targetConcurrency'] as const;
const failures = ['failed', 'timedOut', 'consecutiveFailures'] as const;
const headline = ['asr', 'ner', 'pddMs', 'lossPercent', 'jitterMs', 'oneWay'] as const;
const resources = ['cpuPercent', 'residentBytes', 'rssBytes', 'txBps', 'rxBps'] as const;
const units = { asr: '%', ner: '%', pddMs: ' ms', meanTalkMs: ' s', lossPercent: '%', jitterMs: ' ms', oneWay: '', cpuPercent: '%', rssBytes: ' MiB', residentBytes: ' MiB', txBps: ' bps', rxBps: ' bps' };
const colors: Record<Field, string> = {
  inviteCps: 'var(--chart-1)', cps: 'var(--flow-event-ink)', answerCps: 'var(--flow-success)', targetCps: 'var(--chart-3)',
  active: 'var(--chart-1)', connected: 'var(--flow-success)', targetConcurrency: 'var(--chart-3)',
  failed: 'var(--destructive)', timedOut: 'var(--flow-event-ink)', consecutiveFailures: 'var(--chart-3)',
  asr: 'var(--flow-success)', ner: 'var(--flow-success)', pddMs: 'var(--chart-1)', meanTalkMs: 'var(--chart-1)',
  lossPercent: 'var(--flow-event-ink)', jitterMs: 'var(--chart-1)', oneWay: 'var(--flow-event-ink)',
  cpuPercent: 'var(--chart-1)', rssBytes: 'var(--chart-3)', residentBytes: 'var(--chart-1)',
  txBps: 'var(--flow-event-ink)', rxBps: 'var(--flow-success)',
};
const dashes: Partial<Record<Field, string>> = { targetCps: '5 4', targetConcurrency: '5 4', cps: '2 3', consecutiveFailures: '2 3' };

function reading(sample: PoolLoadSample, field: Field) {
  switch (field) {
    case 'cps': case 'targetCps': case 'active': case 'targetConcurrency': case 'failed': case 'timedOut':
      return sample[field];
  }
  if (sample.loadMeasured !== true) return;
  switch (field) {
    case 'asr': case 'ner': {
      const count = field === 'asr' ? sample.answered : sample.ner;
      return sample.resolved && count != null ? 100 * count / sample.resolved : undefined;
    }
    case 'pddMs': return sample.pddSamples ? sample.pddMs : undefined;
    case 'meanTalkMs': return sample.ended && sample.meanTalkMs != null ? sample.meanTalkMs / 1000 : undefined;
    case 'jitterMs': case 'lossPercent': return sample.rtpSamples ? sample[field] : undefined;
    case 'oneWay': return sample.rtpSamples || sample.oneWay ? sample.oneWay : undefined;
    case 'residentBytes': case 'rssBytes': return sample[field] ? sample[field] / 1048576 : undefined;
    case 'txBps': case 'rxBps': return sample.networkMeasured ? sample[field] ?? 0 : undefined;
    default: return sample[field];
  }
}

function nearest(samples: PoolLoadSample[], elapsed: number) {
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (samples[mid].elapsedMs < elapsed) low = mid + 1;
    else high = mid;
  }
  return low > 0 && elapsed - samples[low - 1].elapsedMs < samples[low].elapsedMs - elapsed ? low - 1 : low;
}

function plot(samples: PoolLoadSample[], fields: Field | readonly Field[]) {
  const keys = typeof fields === 'string' ? [fields] : fields;
  const first = samples[0].elapsedMs;
  const span = samples[samples.length - 1].elapsedMs - first;
  const x = (point: PoolLoadSample) => span ? 500 * (point.elapsedMs - first) / span : 250;
  let peak = fields === 'asr' || fields === 'ner' ? 100 : 1;
  for (const point of samples) {
    for (const field of keys) peak = Math.max(peak, reading(point, field) ?? 0);
  }
  const step = 10 ** Math.floor(Math.log10(peak)) / 2;
  const top = Math.ceil(peak / step) * step;
  const y = (value: number) => 95 - 90 * value / top;
  const traces = keys.map(field => {
    const target = field === 'targetCps' || field === 'targetConcurrency';
    let path = '';
    let contiguous = false;
    let complete = true;
    for (const point of samples) {
      const value = reading(point, field);
      if (value == null) {
        contiguous = false;
        complete = false;
        continue;
      }
      const left = x(point).toFixed(2);
      const height = y(value).toFixed(2);
      path += !contiguous ? `M${left} ${height}h.01` : target ? `H${left}V${height}` : `L${left} ${height}`;
      contiguous = true;
    }
    return { field, path, complete };
  });
  return { first, span, x, y, top, traces };
}

interface HistoryProps {
  samples: PoolLoadSample[];
  current: PoolLoadSample;
  select: (elapsed: number | null, pin?: boolean) => void;
}

interface PlotProps extends HistoryProps {
  fields: Field | readonly Field[];
  title?: string;
  legend?: string;
}

function HistoryPlot({ fields, samples, current, select, title, legend }: PlotProps) {
  const { first, span, x, y, top, traces } = useMemo(() => plot(samples, fields), [samples, fields]);
  const cursor = x(current);
  const primary = traces[0];
  function point(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const elapsed = first + span * (event.clientX - bounds.left) / bounds.width;
    return samples[nearest(samples, elapsed)].elapsedMs;
  }
  if (!title && !primary.path) return null;
  return <div className={cn('relative min-w-0', title && 'mr-1 ml-8')}>
    {title && <div aria-hidden="true" className="absolute inset-y-0 right-full mr-2 flex flex-col justify-between font-mono text-[10px] text-muted-foreground">
      <span>{top}</span><span>0</span>
    </div>}
    <svg role={title ? 'img' : undefined} aria-hidden={!title} aria-label={title} aria-describedby={legend}
      viewBox="0 0 500 100" preserveAspectRatio="none" className={cn('block w-full cursor-crosshair touch-pan-y overflow-visible', title ? 'h-28 @min-[60rem]/charts:h-36' : 'h-6')}
      onPointerMove={event => select(point(event))} onPointerLeave={() => select(null)} onPointerCancel={() => select(null)}
      onPointerDown={event => select(point(event), true)}>
      {title && <path d="M0 5H500M0 27.5H500M0 50H500M0 72.5H500M0 95H500M125 5V95M250 5V95M375 5V95" stroke="var(--border)" fill="none" vectorEffect="non-scaling-stroke" />}
      {span > 0 && primary.complete && <path d={`${primary.path}V95H0Z`} fill={colors[primary.field]} fillOpacity=".08" />}
      {traces.map(({ field, path }) => path && <path key={field} d={path} fill="none" stroke={colors[field]} strokeDasharray={dashes[field]}
        strokeLinecap="round" strokeLinejoin="round" strokeWidth={title ? 2 : 1.5} vectorEffect="non-scaling-stroke" />)}
      {span > 0 && <path d={`M${cursor} 0V100`} stroke="var(--muted-foreground)" strokeOpacity=".45" vectorEffect="non-scaling-stroke" />}
    </svg>
    {traces.map(({ field }) => {
      const value = reading(current, field);
      return value == null ? null : <span key={field} aria-hidden="true"
        className={cn('pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-card', title ? 'size-2' : 'size-1.5')}
        style={{ left: `${cursor / 5}%`, top: `${y(value)}%`, backgroundColor: colors[field] }} />;
    })}
  </div>;
}

function LoadChart({ title, detail, fields, ...history }: HistoryProps & { title: string; detail?: string; fields: readonly Field[] }) {
  const { locale } = useI18n();
  const legend = useId();
  const format = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale]);
  return <figure className={cn('grid min-w-0 content-between gap-2 rounded-lg border bg-card px-3 py-2.5',
    fields === rates && '@min-[32rem]/charts:col-span-2 @min-[50rem]/charts:col-span-1')}>
    <figcaption className="flex flex-wrap items-center justify-between gap-1 font-semibold">
      {title}{detail && <span className="text-[11px] font-normal text-muted-foreground">{detail}</span>}
    </figcaption>
    <dl id={legend} className="flex flex-wrap gap-x-3 gap-y-1.5">
      {fields.map(field => {
        const value = reading(history.current, field);
        return <div key={field} className="min-w-0 grow">
          <dt className="flex items-center gap-1 text-[11px] whitespace-nowrap text-muted-foreground">
            <svg aria-hidden="true" className="h-2 w-3 shrink-0"><path d="M0 4H12" stroke={colors[field]} strokeWidth="2" strokeDasharray={dashes[field]} /></svg>
            {poolLoadCopy[locale].labels[field]}
          </dt>
          <dd className={cn('text-lg font-semibold tracking-tight', field === 'failed' && value && 'text-destructive')}>
            {value == null ? '—' : format.format(value)}
          </dd>
        </div>;
      })}
    </dl>
    <HistoryPlot {...history} fields={fields} title={title} legend={legend} />
    <div aria-hidden className="ml-8 flex justify-between font-mono text-[10px] text-muted-foreground">
      <span>{(history.samples[0].elapsedMs / 1000).toFixed(1)} s</span>
      <span>{(history.samples[history.samples.length - 1].elapsedMs / 1000).toFixed(1)} s</span>
    </div>
  </figure>;
}

function scaled(value: number, base: number, units: readonly string[], format: Intl.NumberFormat) {
  let index = 0;
  while (value >= base && index < units.length - 1) {
    value /= base;
    index++;
  }
  return `${format.format(value)} ${units[index]}`;
}

function Measurements({ current, secondary, ...history }: HistoryProps & { secondary?: boolean }) {
  const { locale } = useI18n();
  const text = poolLoadCopy[locale];
  const format = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale]);
  const hints: Partial<Record<Field, string>> = { asr: text.asr, ner: text.ner, pddMs: text.pdd, cpuPercent: text.cpu };
  return <dl className={cn('grid min-w-0 gap-2', secondary
    ? 'grid-cols-2 @min-[32rem]/charts:grid-cols-3 @min-[60rem]/charts:grid-cols-5'
    : 'grid-cols-2 @min-[26rem]/charts:grid-cols-3 @min-[54rem]/charts:grid-cols-6')}>
    {(secondary ? resources : headline).map(field => {
      const value = reading(current, field);
      if (field === 'rssBytes' && value == null) return null;
      const problem = (field === 'oneWay' || field === 'lossPercent') && value != null && value > 0;
      return <div key={field} className={cn('flex min-w-0 flex-col gap-1 rounded-lg border bg-card px-3 py-2',
        problem && 'border-[var(--flow-failure-border)] bg-[var(--flow-failure-bg)]')}>
        <dt title={hints[field]} className="font-medium text-muted-foreground">{text.labels[field]}</dt>
        <dd className={cn('grow font-semibold tracking-tight wrap-anywhere', secondary ? 'text-lg' : 'text-2xl',
          problem ? 'text-destructive' : value == null && 'text-muted-foreground')}>
          {value == null ? '—' : field === 'txBps' || field === 'rxBps'
            ? scaled(value, 1000, ['bps', 'kbps', 'Mbps', 'Gbps'], format)
            : <>{format.format(value)}<span className="text-sm font-medium">{units[field]}</span></>}
        </dd>
        <HistoryPlot {...history} current={current} fields={field} />
      </div>;
    })}
  </dl>;
}

function Responses({ current, onShowCall }: { current: PoolLoadSample; onShowCall?: (callId: string) => void }) {
  const { locale } = useI18n();
  const text = poolLoadCopy[locale];
  const measured = current.loadMeasured === true;
  const callId = measured && current.lastFailedCallId;
  const callLabel = callId && redactSip(callId);
  const codes = measured && current.codes;
  const entries = useMemo(() => codes ? Object.entries(codes).filter((entry): entry is [string, number] => entry[1] != null) : [], [codes]);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  return <section aria-label={text.codes} className="grid min-w-0 content-start gap-2.5 rounded-xl border bg-card p-3">
    <h4 className="flex items-center gap-1.5 font-semibold"><Radio aria-hidden="true" className="size-3.5 text-[var(--accent-text)]" />{text.codes}</h4>
    {total ? <dl className="grid max-h-32 gap-2 overflow-auto pr-1">
      {entries.map(([code, count]) => {
        const percent = 100 * count / total;
        return <div key={code} className="flex items-center gap-2">
          <dt className="font-mono font-semibold">{code}</dt>
          <dd className="flex min-w-0 flex-1 items-center gap-2">
            <span aria-hidden="true" className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-secondary">
              <span className={cn('block h-full rounded-full', code.startsWith('2') ? 'bg-[var(--flow-success)]' : Number(code) >= 500 ? 'bg-destructive' : 'bg-[var(--flow-event-ink)]')}
                style={{ width: `${percent}%` }} />
            </span>
            <span className="font-semibold">{count.toLocaleString(locale)}</span>
            <span className="w-12 text-right text-[11px] text-muted-foreground">{percent.toFixed(1)}%</span>
          </dd>
        </div>;
      })}
    </dl> : <p className="text-muted-foreground">{codes || (measured && current.resolved === 0) ? text.noCodes : text.missing}</p>}
    {measured && <div className="flex flex-wrap gap-x-3 gap-y-1 border-t pt-2 text-[11px] text-muted-foreground">
      <span>{text.resolved} {current.resolved?.toLocaleString(locale) ?? '—'}</span>
      <span>{text.ended} {current.ended?.toLocaleString(locale) ?? '—'}</span>
      <span>{text.labels.meanTalkMs} {reading(current, 'meanTalkMs')?.toFixed(2) ?? '—'} s</span>
      <span>{text.pddSamples} {current.pddSamples?.toLocaleString(locale) ?? '—'}</span>
      <span>{text.rtp} {current.rtpSamples?.toLocaleString(locale) ?? '—'}</span>
    </div>}
    {callId && <div className="grid min-w-0 gap-1 border-t pt-2">
      <span className="font-medium text-destructive">{text.lastFailed}</span>
      {onShowCall ? <Button type="button" variant="link" size="xs" className="min-w-0 justify-start font-mono has-[>svg]:px-0"
        aria-label={`${text.lastFailed}: ${callLabel}`} title={`${callLabel}`} onClick={() => onShowCall(callId)}>
        <span className="truncate">{callLabel}</span><ArrowUpRight aria-hidden="true" />
      </Button> : <span className="font-mono wrap-anywhere">{callLabel}</span>}
    </div>}
  </section>;
}

export const PoolLoadCharts = memo(function PoolLoadCharts({ samples: historySamples, onShowCall }: Pick<HistoryProps, 'samples'> & { onShowCall?: (callId: string) => void }) {
  const { locale, messages: { scenarioTest: copy } } = useI18n();
  const text = poolLoadCopy[locale];
  const bytes = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale]);
  const [range, setRange] = useState(0);
  const samples = useMemo(() => {
    if (!range) return historySamples;
    const cutoff = historySamples[historySamples.length - 1].elapsedMs - range * 1000;
    const start = historySamples.findIndex(s => s.elapsedMs >= cutoff);
    return start > 0 ? historySamples.slice(start) : historySamples;
  }, [historySamples, range]);
  const [pinned, setPinned] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const first = samples[0].elapsedMs;
  const last = samples[samples.length - 1].elapsedMs;
  const selected = hover ?? pinned;
  const following = selected == null || selected < first;
  const index = following ? samples.length - 1 : nearest(samples, selected);
  const current = samples[index];
  const previous = samples[index - 1];
  const interval = following && current.final && previous?.elapsedMs > 0 ? previous : current;
  function select(elapsed: number | null, pin = false) {
    setHover(pin ? null : elapsed);
    if (pin) setPinned(elapsed);
  }
  const history = { samples, current, select };
  return <div className="@container/charts grid min-w-0 gap-2.5">
    {historySamples.length > 1 && <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      <div role="group" aria-label={text.range} className="flex rounded-md border bg-card p-0.5">
        {[30, 60, 0].map(seconds => (
          <Button key={seconds} size="xs" variant={range === seconds ? 'secondary' : 'ghost'} aria-pressed={range === seconds}
            onClick={() => { setRange(seconds); select(null, true); }}>
            {seconds ? `${seconds} s` : text.all}
          </Button>
        ))}
      </div>
      <span className="flex items-center gap-1 font-mono text-foreground"><Timer className="size-3.5" aria-hidden />{current.elapsedMs / 1000} s</span>
      {samples.length > 1 && <Slider min={0} max={samples.length - 1} step={1} value={index} aria-label={text.sample} title={text.inspect}
        aria-valuetext={`${current.elapsedMs / 1000} s · INVITE ${reading(interval, 'inviteCps')?.toFixed(2) ?? '—'} · ${text.labels.active} ${current.active} · ${text.labels.failed} ${current.failed}`}
        className="min-w-20 flex-1" onValueChange={i => select(samples[i].elapsedMs, true)} />}
      {pinned != null && pinned >= first && <><Badge variant="outline">{text.pinned}</Badge>
        <Button type="button" size="xs" variant="secondary" onClick={() => select(null, true)}><History aria-hidden />{text.latest}</Button></>}
    </div>}
    <Measurements {...history} />
    <div className="grid min-w-0 gap-2.5 @min-[32rem]/charts:grid-cols-2 @min-[50rem]/charts:grid-cols-[1.25fr_1fr_1fr]">
      <LoadChart {...history} fields={rates} title={copy.measuredCps} current={interval}
        detail={interval !== current ? `${text.lastInterval} · ${interval.elapsedMs / 1000} s` : undefined} />
      <LoadChart {...history} fields={occupancy} title={copy.activeSlots} detail={`${copy.peakSlots} ${current.peakActive.toLocaleString(locale)}`} />
      <LoadChart {...history} fields={failures} title={copy.failedRuns} />
    </div>
    <div className="grid min-w-0 gap-2.5 @min-[48rem]/charts:grid-cols-[minmax(16rem,1fr)_minmax(0,1.3fr)]">
      <Responses current={current} onShowCall={onShowCall} />
      <div className="grid min-w-0 content-start gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h4 className="flex items-center gap-1.5 font-semibold"><Cpu aria-hidden className="size-4 text-[var(--accent-text)]" />{text.generator}</h4>
          <span className="text-[11px] text-muted-foreground" title={text.scope}>{text.network}</span>
          {current.networkMeasured && <span className="ml-auto flex gap-3 text-[11px] tabular-nums">
            <span>TX {scaled(current.txBytes ?? 0, 1024, ['B', 'KiB', 'MiB', 'GiB'], bytes)}</span>
            <span>RX {scaled(current.rxBytes ?? 0, 1024, ['B', 'KiB', 'MiB', 'GiB'], bytes)}</span>
          </span>}
        </div>
        <Measurements {...history} secondary />
        <Disclosure className="rounded-lg border bg-card px-3 py-2 text-muted-foreground" triggerClassName="font-medium" title={text.definitions}>
          <p className="pt-2 leading-5">{text.rates} {current.loadMeasured === true && text.ratios} {text.cpu}. {text.scope} {text.missing}</p>
        </Disclosure>
      </div>
    </div>
  </div>;
});
