import { logApi, type PoolPoint, type RunDetail, type Series } from './api';

type Pool = NonNullable<PoolPoint['telemetry']>;

export interface ComparisonMetrics {
  attempted?: number;
  answered?: number;
  asr?: number | null;
  pddMs?: number;
  lossPercent?: number;
  jitterMs?: number;
  oneWay?: number;
  failed?: number;
  timedOut?: number;
}

function peak(current: number | undefined, sample: number | null) {
  if (sample == null) return current;
  return current == null ? sample : Math.max(current, sample);
}

function poolTotals(run: RunDetail, series: Series): ComparisonMetrics {
  const final = new Map<string, Pool | PoolPoint>();
  for (const point of series.pool) {
    if (point.final) final.set(point.poolId, point.telemetry ?? point);
  }
  for (const pool of run.failure?.metrics?.pools ?? []) {
    if (pool.final) final.set(pool.poolId, pool);
  }
  const totals: ComparisonMetrics = {};
  let pddSum = 0;
  let pddSamples = 0;
  let resolved = 0;
  for (const pool of final.values()) {
    totals.failed = (totals.failed ?? 0) + pool.failed;
    if (pool.timedOut != null) totals.timedOut = (totals.timedOut ?? 0) + pool.timedOut;
    if (!('loadMeasured' in pool) || !pool.loadMeasured) continue;
    totals.attempted = (totals.attempted ?? 0) + pool.invites;
    totals.answered = (totals.answered ?? 0) + pool.answered;
    resolved += pool.resolved;
    if (pool.pddSamples > 0) {
      pddSamples += pool.pddSamples;
      pddSum += pool.pddSamples * pool.pddMs;
    }
    if (pool.rtpSamples > 0 || pool.oneWay > 0) totals.oneWay = (totals.oneWay ?? 0) + pool.oneWay;
    if (pool.rtpSamples > 0) {
      totals.lossPercent = peak(totals.lossPercent, pool.lossPercent);
      totals.jitterMs = peak(totals.jitterMs, pool.jitterMs);
    }
  }
  if (pddSamples) totals.pddMs = pddSum / pddSamples;
  if (resolved > 0 && totals.answered != null) totals.asr = totals.answered * 100 / resolved;
  return totals;
}

async function savedCalls(runId: string, signal: AbortSignal): Promise<ComparisonMetrics> {
  let attempted = 0;
  let answered = 0;
  let failed = 0;
  let after: string | undefined;
  do {
    const page = await logApi.listCalls(runId, { after, limit: 500 });
    signal.throwIfAborted();
    if (page.pending) return {};
    for (const call of page.calls) {
      if (!call.finalCode && call.problems) continue;
      attempted++;
      if (call.finalCode && call.finalCode >= 200 && call.finalCode < 300) answered++;
      if (call.result === 'failed') failed++;
    }
    after = page.next;
  } while (after);
  return attempted ? { attempted, answered, failed, asr: answered * 100 / attempted } : {};
}

export async function runComparisonMetrics(run: RunDetail, signal: AbortSignal) {
  const series = await logApi.getSeries(run.id);
  signal.throwIfAborted();
  const totals = poolTotals(run, series);
  const metrics = run.failure?.metrics;
  const measuredPool = totals.attempted != null;
  if (!measuredPool) {
    const calls = await savedCalls(run.id, signal);
    totals.attempted = metrics?.attempted ?? calls.attempted;
    totals.answered = metrics?.answered ?? calls.answered;
    totals.asr = metrics ? metrics.asr : calls.asr;
    totals.failed ??= calls.failed;
  }
  totals.lossPercent ??= metrics?.rtp?.lossPercent ?? undefined;
  totals.jitterMs ??= metrics?.rtp?.jitterMs ?? undefined;
  if (totals.lossPercent == null || totals.jitterMs == null) {
    let loss: number | undefined;
    let jitter: number | undefined;
    for (const sample of series.rtp) {
      loss = peak(loss, sample.lossPercent);
      jitter = peak(jitter, sample.jitterMs);
    }
    totals.lossPercent ??= loss;
    totals.jitterMs ??= jitter;
  }
  return { totals, measuredPool };
}
