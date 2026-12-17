import { useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Activity, Clock3 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { redactSip } from '../lib/redact-sip';
import { PoolLoadCharts } from './pool-load-charts';
import { PoolLoadControls, type PoolControlHandlers } from './pool-load-controls';
import { poolLoadCopy } from './pool-load-messages';

export const POOL_LOAD_EVENT = 'scenario:pool-load';
export const MAX_LOAD_SAMPLES = 120;

const POOL_OUTCOMES = ['succeeded', 'failed', 'timedOut', 'canceled', 'notStarted'] as const;

export interface PoolLoadSample {
  poolId: string;
  elapsedMs: number;
  targetCps: number;
  targetConcurrency?: number;
  maxCps?: number;
  maxConcurrency?: number;
  maxTotal?: number;
  cps: number;
  planned?: number | null;
  started: number;
  active: number;
  peakActive: number;
  succeeded?: number | null;
  failed: number;
  timedOut?: number | null;
  canceled?: number | null;
  notStarted?: number | null;
  loadMeasured?: boolean;
  invites?: number | null;
  resolved?: number | null;
  answered?: number | null;
  connected?: number | null;
  inviteCps?: number | null;
  answerCps?: number | null;
  pddMs?: number | null;
  pddSamples?: number | null;
  ner?: number | null;
  meanTalkMs?: number | null;
  ended?: number | null;
  codes?: Partial<Record<string, number>> | null;
  lossPercent?: number | null;
  jitterMs?: number | null;
  rtpSamples?: number | null;
  oneWay?: number | null;
  consecutiveFailures?: number | null;
  lastFailedCallId?: string;
  paused?: boolean;
  draining?: boolean;
  stage?: number;
  stopReason?: string;
  cpuPercent?: number | null;
  rssBytes?: number | null;
  residentBytes?: number;
  networkMeasured?: boolean;
  txBps?: number;
  rxBps?: number;
  txBytes?: number;
  rxBytes?: number;
  final: boolean;
}

export interface PoolLoadEvent {
  runId: string;
  sample: PoolLoadSample;
}

interface PoolLoadMonitorProps extends PoolControlHandlers {
  pools: { id: string; label: string; endpoint?: string }[];
  history: ReadonlyMap<string, PoolLoadSample[]>;
  running: boolean;
  title?: string;
  onShowCall?: (callId: string) => void;
}

export function PoolLoadMonitor({ history, pools, running, title, onApply, onControl, onShowCall }: PoolLoadMonitorProps) {
  const { locale, messages: { scenarioTest: copy } } = useI18n();
  const text = poolLoadCopy[locale];
  const [selectedPool, setSelectedPool] = useState('');
  const activePool = pools.find(({ id }) => id === selectedPool) ?? pools.find(({ id }) => history.has(id)) ?? pools[0];
  const samples = activePool ? history.get(activePool.id) : undefined;
  const latest = samples?.at(-1);
  const live = running && !latest?.final;
  const draining = live && (latest?.draining || latest?.notStarted === 0);
  const paused = live && !draining && latest?.paused;
  const limits = latest?.targetConcurrency && latest.maxCps && latest.maxConcurrency ? onApply : undefined;
  const editable = live && !draining && (limits || onControl);
  const planned = latest?.planned;
  const progress = planned && latest ? Math.min(100, 100 * latest.started / planned) : null;
  const hasFinalOutcomes = latest?.final && POOL_OUTCOMES.some(field => field !== 'failed' && latest[field] != null);

  return <section aria-label={title ?? copy.liveLoad} className="@container/pool grid min-w-0 gap-3 text-xs tabular-nums">
    <header className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><Activity aria-hidden="true" className="size-4 text-[var(--accent-text)]" />{title ?? copy.liveLoad}</h3>
      {latest && <>
        <Badge variant="secondary" className={cn(live && 'bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]',
          (paused || draining) && 'bg-[var(--flow-event)] text-[var(--flow-event-ink)]')}>
          {live && <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />}
          {draining ? text.draining : paused ? text.paused : live ? text.live : latest.final ? copy.finalLoad : text.stored}
        </Badge>
        {latest.stage != null && latest.stage > 0 && <Badge variant="outline">{text.stage} {latest.stage}</Badge>}
        <span className="inline-flex items-center gap-1.5 font-mono text-muted-foreground" title={text.elapsed}>
          <Clock3 aria-hidden="true" className="size-3.5" />{(latest.elapsedMs / 1000).toFixed(1)} s
        </span>
      </>}
      {activePool?.endpoint && <code className="max-w-full truncate text-muted-foreground">{activePool.endpoint}</code>}
      {pools.length > 1 ? <Select value={activePool.id} onValueChange={setSelectedPool}>
        <SelectTrigger aria-label={copy.pool} size="sm" className="ml-auto max-w-56"><SelectValue /></SelectTrigger>
        <SelectContent>{pools.map(({ id, label }) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent>
      </Select> : activePool && <span className="ml-auto min-w-0 truncate font-medium text-muted-foreground" title={activePool.label}>{activePool.label}</span>}
    </header>
    {!samples?.length || !latest ? <p role="status" className="rounded-lg border border-dashed px-3 py-6 text-center text-muted-foreground">{copy.waitingForPool}</p> : <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border bg-card px-3 py-2">
        <div className="flex min-w-0 flex-auto flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="font-semibold">{copy.totalStarted} {latest.started.toLocaleString(locale)}</span>
          {planned != null && <span className="text-muted-foreground">{copy.plannedPoolRuns} {planned.toLocaleString(locale)}</span>}
          {progress != null && <div className="flex min-w-0 flex-1 basis-32 items-center gap-2">
            <div role="progressbar" aria-label={text.progress} aria-valuemin={0} aria-valuemax={planned ?? undefined} aria-valuenow={latest.started}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
              <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
            </div>
            <span className="font-medium text-[var(--accent-text)]">{progress.toFixed(1)}%</span>
          </div>}
        </div>
        {latest.loadMeasured === true && <dl className="flex flex-wrap gap-x-4 gap-y-1">
          {!latest.final && <><div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">{text.pace}</dt>
            <dd className="text-base font-semibold text-[var(--accent-text)]">{latest.inviteCps?.toLocaleString(locale, { maximumFractionDigits: 1 }) ?? '—'}
              <span className="text-xs font-normal text-muted-foreground"> / {latest.targetCps.toLocaleString(locale)}</span>
            </dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">{text.sessions}</dt>
            <dd className="text-base font-semibold text-[var(--flow-success-text)]">{latest.connected?.toLocaleString(locale) ?? '—'}</dd>
          </div></>}
          {(['invites', 'resolved', 'answered'] as const).map(key => <div key={key} className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">{text[key]}</dt>
            <dd className="text-sm font-semibold">{latest[key]?.toLocaleString(locale) ?? '—'}</dd>
          </div>)}
        </dl>}
      </div>
      {(latest.stopReason || draining) && <p role="status" className="rounded-md bg-secondary px-3 py-2 wrap-anywhere">
        {latest.stopReason && <span className="font-medium">{text.stopReason}: {redactSip(latest.stopReason)} </span>}{draining && text.drainingHint}
      </p>}
      {hasFinalOutcomes && <section aria-label={copy.finalPoolOutcomes} className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border bg-card px-3 py-2.5">
        <h4 className="font-semibold">{copy.finalPoolOutcomes}</h4>
        <dl className="flex flex-1 flex-wrap justify-between gap-x-4 gap-y-1.5">
          {POOL_OUTCOMES.map(field => {
            const count = latest[field];
            return count == null ? null : <div key={field}>
              <dt className="whitespace-nowrap text-muted-foreground">{copy.poolOutcomes[field]}</dt>
              <dd className={cn('text-base font-semibold', field === 'succeeded' && count > 0 && 'text-[var(--flow-success-text)]',
                (field === 'failed' || field === 'timedOut') && count > 0 && 'text-destructive')}>{count.toLocaleString(locale)}</dd>
            </div>;
          })}
        </dl>
      </section>}
      <div key={latest.poolId} className="grid min-w-0 items-start gap-3">
        {editable && <PoolLoadControls sample={latest} onApply={limits} onControl={onControl} />}
        <PoolLoadCharts samples={samples} onShowCall={onShowCall} />
      </div>
    </>}
  </section>;
}
