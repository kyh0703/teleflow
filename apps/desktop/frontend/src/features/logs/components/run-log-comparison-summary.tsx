import { memo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { poolLoadCopy } from '@/features/execution/components/pool-load-messages';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { cn } from '@/lib/utils';
import type { RunDetail } from '../api';
import { runComparisonMetrics, type ComparisonMetrics } from '../run-comparison-metrics';
import { openRunLog } from '../store/run-log-store';

function useMetrics(run: RunDetail) {
  return useQuery({
    queryKey: ['runLogs', 'comparisonMetrics', run.id],
    queryFn: ({ signal }) => runComparisonMetrics(run, signal),
    gcTime: 0,
  }, queryClient);
}

function RunLabel({ label, run }: { label: string; run: RunDetail }) {
  const { locale, messages: { runLogs: copy } } = useI18n();
  const dropped = run.dropped + (run.droppedProtected ?? 0);
  return <div className="min-w-0 space-y-1">
    <div className="flex items-center gap-2">
      <span className="font-medium text-muted-foreground">{label}</span>
      <span className={cn('font-semibold', run.outcome === 'failed' && 'text-destructive', run.outcome === 'completed' && 'text-[var(--flow-success-text)]')}>
        {copy[run.outcome as 'completed'] ?? run.outcome}
      </span>
      <Button className="ml-auto" type="button" size="icon-xs" variant="ghost" title={copy.openRun} aria-label={`${label} · ${copy.openRun}`} onClick={() => openRunLog({ runId: run.id })}>
        <ArrowUpRight aria-hidden />
      </Button>
    </div>
    <p className="text-sm font-semibold wrap-anywhere">{run.scenarioName || run.id}</p>
    <p className="text-muted-foreground tabular-nums">{run.testRunId ? `#${run.testRunId} · ` : ''}{new Date(run.startedAt).toLocaleString(locale)}</p>
    {dropped > 0 && <p className="text-[var(--flow-event-ink)]">{copy.dropped.replace('{count}', String(dropped))}</p>}
  </div>;
}

interface MetricRow {
  key: keyof ComparisonMetrics;
  label: string;
  unit?: '%' | ' ms';
  better?: 'higher' | 'lower';
}

function MetricTable({ base, other }: { base?: ComparisonMetrics; other?: ComparisonMetrics }) {
  const { locale, messages: { scenarioTest: copy } } = useI18n();
  const ko = locale === 'ko';
  const pool = poolLoadCopy[locale];
  const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const signed = new Intl.NumberFormat(locale, { maximumFractionDigits: 3, signDisplay: 'exceptZero' });
  const rows: MetricRow[] = [
    { key: 'attempted', label: copy.historyAttempts },
    { key: 'answered', label: pool.answered },
    { key: 'asr', label: 'ASR', unit: '%', better: 'higher' },
    { key: 'pddMs', label: ko ? '평균 PDD' : 'Mean PDD', unit: ' ms', better: 'lower' },
    { key: 'lossPercent', label: pool.labels.lossPercent, unit: '%', better: 'lower' },
    { key: 'jitterMs', label: `RTP ${ko ? '지터' : 'jitter'}`, unit: ' ms', better: 'lower' },
    { key: 'oneWay', label: ko ? '단방향 RTP' : 'One-way RTP', better: 'lower' },
    { key: 'failed', label: pool.labels.failed, better: 'lower' },
  ];
  if (base?.timedOut != null || other?.timedOut != null) rows.push({ key: 'timedOut', label: pool.labels.timedOut, better: 'lower' });
  if (!rows.some(({ key }) => base?.[key] != null || other?.[key] != null)) {
    if (!base || !other) return null;
    return <p role="status" className="m-auto p-4 text-center leading-5 text-muted-foreground">{ko
      ? '두 실행 모두 저장된 통화·RTP 지표가 없습니다. 실행 로그에서 SIP 메시지를 확인하세요.'
      : 'No call or RTP measurements were saved for either run. Open the run logs to inspect SIP messages.'}</p>;
  }
  return <Table aria-label={copy.historyCompare} className="text-xs tabular-nums [&_td]:px-3 [&_td]:py-1 [&_td]:text-right [&_td]:whitespace-nowrap [&_th]:h-7">
    <TableHeader className="bg-muted/60 [&_th]:text-muted-foreground">
      <TableRow>
        <TableHead scope="col">{copy.historyMetric}</TableHead>
        <TableHead className="text-right" scope="col">{ko ? '이전' : 'Before'}</TableHead>
        <TableHead className="text-right" scope="col">{ko ? '이후' : 'After'}</TableHead>
        <TableHead className="text-right" scope="col">{copy.historyChange}</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {rows.map(({ key, label, unit = '', better }) => {
        const before = base?.[key];
        const after = other?.[key];
        const delta = before != null && after != null ? after - before : null;
        const change = delta == null ? null : signed.format(delta);
        const improved = delta != null && (better === 'higher' ? delta > 0 : delta < 0);
        return <TableRow key={key}>
          <TableHead scope="row">{label}</TableHead>
          <TableCell className="text-muted-foreground">{before == null ? '—' : `${value.format(before)}${unit}`}</TableCell>
          <TableCell className="font-semibold">{after == null ? '—' : `${value.format(after)}${unit}`}</TableCell>
          <TableCell className={cn('font-medium text-muted-foreground', change && change !== '0' && better && (improved ? 'text-[var(--flow-success-text)]' : 'text-destructive'))}>
            {change == null ? '—' : `${change}${unit === '%' ? (ko ? '%p' : ' pp') : unit}`}
          </TableCell>
        </TableRow>;
      })}
    </TableBody>
  </Table>;
}

export const RunLogComparisonSummary = memo(function RunLogComparisonSummary({ runs }: { runs: [RunDetail, RunDetail] }) {
  const { locale, messages: { runLogs: copy } } = useI18n();
  const ko = locale === 'ko';
  const base = useMetrics(runs[0]);
  const other = useMetrics(runs[1]);
  return <div className="operator-panel grid shrink-0 grid-cols-1 overflow-hidden text-xs lg:grid-cols-[minmax(18rem,30%)_minmax(0,1fr)]">
    <div className="grid content-start gap-3 border-b p-3 sm:grid-cols-2 lg:grid-cols-1 lg:border-r lg:border-b-0">
      <RunLabel label={`${ko ? '이전' : 'Before'} · ${copy.baseRun}`} run={runs[0]} />
      <RunLabel label={`${ko ? '이후' : 'After'} · ${copy.otherRun}`} run={runs[1]} />
      <p className="col-span-full text-xs leading-5 text-muted-foreground">{ko
        ? '변화는 비교 실행에서 기준 실행을 뺀 값입니다. 비율 차이는 %p, 측정값이 없는 항목은 —로 표시합니다.'
        : 'Change = after minus before. Rate changes are in percentage points (pp). A dash means no measurement.'}</p>
      {(base.data?.measuredPool || other.data?.measuredPool) && <p className="col-span-full leading-5 text-muted-foreground">{ko
        ? '풀 ASR은 결과가 확정된 INVITE 기준입니다. RTP는 풀별 최종값 중 최댓값을 표시합니다.'
        : 'Pool ASR counts resolved INVITEs. RTP uses the highest final reading across pools.'}</p>}
    </div>
    <div className="flex min-w-0 flex-col">
      {[base, other].map((query, index) => query.isError && <div key={index} role="alert" className="p-3 wrap-anywhere text-destructive">
        {index ? copy.otherRun : copy.baseRun} · {String(query.error).includes('run log storage unavailable') ? copy.storageUnavailable : redactSip(String(query.error))}
        <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>{copy.retry}</Button>
      </div>)}
      {base.isLoading || other.isLoading ? <p role="status" className="m-auto p-4 text-muted-foreground">{copy.loading}</p>
        : <MetricTable base={base.data?.totals} other={other.data?.totals} />}
    </div>
  </div>;
});
