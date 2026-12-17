import { useState, type ReactNode } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, AudioLines } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { useI18n } from '@/lib/i18n/provider';
import type { Run } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { redactSip } from '../lib/redact-sip';

interface Comparison {
  baseline?: Run;
  current: Run;
}

interface Metric {
  label: string;
  old: number | null | undefined;
  next: number | null | undefined;
  unit?: '%' | ' ms' | ' s';
  better?: 'higher' | 'lower';
}

interface TableProps extends Comparison {
  title: string;
  rows: Metric[];
  children?: ReactNode;
}

export function ComparisonTable({ title, baseline, current, rows, children }: TableProps) {
  const { locale, messages: { scenarioTest: copy } } = useI18n();
  const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const signed = new Intl.NumberFormat(locale, { maximumFractionDigits: 3, signDisplay: 'exceptZero' });

  function change({ old, next, better, unit }: Metric) {
    if (old == null || next == null) return '—';
    const delta = next - old;
    const number = signed.format(delta);
    const text = `${number}${unit === '%' ? ' pp' : unit ?? ''}`;
    if (number === '0') return text;
    const improved = better === 'higher' ? delta > 0 : delta < 0;
    const tone = !better ? 'bg-accent text-[var(--accent-text)]' : improved
      ? 'bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]'
      : 'bg-[var(--flow-failure-bg)] text-destructive';
    const Arrow = delta > 0 ? ArrowUpRight : ArrowDownRight;
    return <Badge className={`rounded-md ${tone}`} variant="secondary"><Arrow aria-hidden="true" />{text}</Badge>;
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-lg border bg-card">
      <Table aria-label={title} className="text-xs tabular-nums [&_td]:px-2.5 [&_td]:py-1.5 [&_td]:text-right [&_td]:whitespace-nowrap [&_th]:h-9 [&_th]:px-2.5 [&_th]:py-1.5">
        <TableHeader className="bg-muted/60 [&_th]:text-muted-foreground">
          <TableRow>
            <TableHead scope="col">{copy.historyMetric}</TableHead>
            <TableHead className="text-right" scope="col">{copy.baselineRun}{baseline && ` · #${baseline.id}`}</TableHead>
            <TableHead className="text-right" scope="col">{copy.currentRun} · #{current.id}</TableHead>
            <TableHead className="text-right" scope="col">{copy.historyChange}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {children}
          {rows.map((row) => (
            <TableRow key={row.label}>
              <TableHead className="whitespace-normal" scope="row">{row.label}</TableHead>
              <TableCell className="text-muted-foreground">{row.old == null ? '—' : `${value.format(row.old)}${row.unit ?? ''}`}</TableCell>
              <TableCell className="font-semibold">{row.next == null ? '—' : `${value.format(row.next)}${row.unit ?? ''}`}</TableCell>
              <TableCell className="text-muted-foreground">{change(row)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

type SavedPool = NonNullable<Run['verdict']['metrics']['pools']>[number];

const outcomes = ['succeeded', 'failed', 'timedOut', 'canceled', 'notStarted'] as const;

function averageInviteCps(sample?: SavedPool) {
  if (sample?.invites == null || sample.elapsedMs <= 0) return null;
  return sample.invites * 1000 / sample.elapsedMs;
}

function FailedCallLink({ run, callId }: { run: Run; callId: string }) {
  const { locale } = useI18n();
  const displayId = redactSip(callId);
  const action = locale === 'ko' ? 'SIP 로그 · 저장된 녹취 확인' : 'SIP logs · recording if saved';
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-dashed px-2.5 py-1.5 text-xs">
      <span className="font-medium">#{run.id} · {locale === 'ko' ? '마지막 실패 통화' : 'Last failed call'}</span>
      <code className="min-w-0 flex-auto basis-32 select-text break-all text-muted-foreground">{displayId}</code>
      <Button className="ml-auto" type="button" size="xs" variant="outline"
        aria-label={`${action} · #${run.id} · ${displayId}`}
        onClick={() => openRunLog({ testRunId: run.id, sipCallId: callId })}>
        <AudioLines aria-hidden="true" />{action}
      </Button>
    </div>
  );
}

export function PoolComparison({ baseline, current }: Comparison) {
  const { locale, messages } = useI18n();
  const copy = messages.scenarioTest;
  const ko = locale === 'ko';
  const [selected, setSelected] = useState('');
  const pools = new Map<string, { before?: SavedPool; now?: SavedPool }>();
  for (const now of current.verdict.metrics.pools ?? []) {
    if (now.final) pools.set(now.poolId, { now });
  }
  let shared: string | undefined;
  for (const before of baseline?.verdict.metrics.pools ?? []) {
    if (!before.final) continue;
    const pair = pools.get(before.poolId);
    if (pair) {
      pair.before = before;
      shared ??= before.poolId;
    } else {
      pools.set(before.poolId, { before });
    }
  }
  const poolId = pools.has(selected) ? selected : shared ?? pools.keys().next().value;
  if (!poolId) return null;
  const { before, now } = pools.get(poolId)!;
  const previous = before?.loadMeasured ? before : undefined;
  const latest = now?.loadMeasured ? now : undefined;
  const rows: Metric[] = [
    { label: ko ? '평균 INVITE CPS' : 'Average INVITE CPS', old: averageInviteCps(previous), next: averageInviteCps(latest) },
    { label: ko ? 'INVITE CPS · 마지막 표본' : 'INVITE CPS · last sample', old: previous?.inviteCps, next: latest?.inviteCps },
    { label: ko ? '풀 실행 시간' : 'Pool duration', old: before && before.elapsedMs / 1000, next: now && now.elapsedMs / 1000, unit: ' s' },
    { label: ko ? '최초 INVITE' : 'Initial INVITEs', old: previous?.invites, next: latest?.invites },
    { label: ko ? '응답 통화' : 'Answered calls', old: previous?.answered, next: latest?.answered },
    { label: ko ? '평균 PDD' : 'Mean PDD', old: previous?.pddSamples ? previous.pddMs : null, next: latest?.pddSamples ? latest.pddMs : null, unit: ' ms', better: 'lower' },
    { label: ko ? '최대 동시 실행' : 'Peak active slots', old: before?.peakActive, next: now?.peakActive },
    { label: copy.plannedPoolRuns, old: before?.planned, next: now?.planned },
    { label: copy.totalStarted, old: before?.started, next: now?.started },
  ];
  for (const key of outcomes) {
    rows.push({ label: copy.poolOutcomes[key], old: before?.[key], next: now?.[key],
      better: key === 'failed' || key === 'timedOut' ? 'lower' : undefined });
  }
  const codes = Object.keys({ ...previous?.codes, ...latest?.codes }).sort();
  for (const code of codes) {
    rows.push({
      label: `${ko ? '최초 INVITE 최종 응답' : 'Final INVITE response'} · SIP ${code}`,
      old: previous ? previous.codes?.[`${Number(code)}`] ?? 0 : null,
      next: latest ? latest.codes?.[`${Number(code)}`] ?? 0 : null,
    });
  }

  return (
    <section className="grid min-w-0 grid-cols-1 gap-2">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <Activity className="size-4 text-[var(--accent-text)]" aria-hidden="true" />{messages.runLogs.poolLoad}
        </h3>
        {pools.size > 1 ? (
          <Select value={poolId} onValueChange={setSelected}>
            <SelectTrigger aria-label={copy.pool} size="sm" className="max-w-56"><SelectValue /></SelectTrigger>
            <SelectContent>{Array.from(pools.keys(), id => <SelectItem key={id} value={id}>{redactSip(id)}</SelectItem>)}</SelectContent>
          </Select>
        ) : <Badge className="max-w-full" variant="outline"><span className="truncate font-mono">{redactSip(poolId)}</span></Badge>}
      </div>
      <ComparisonTable title={`${messages.runLogs.poolLoad} · ${redactSip(poolId)}`} baseline={baseline} current={current} rows={rows} />
      <p className="text-xs leading-5 text-muted-foreground">
        {ko ? '평균은 최초 INVITE 수를 풀 실행 시간(초)으로 나눈 값입니다. 마지막 표본은 통화가 끝나는 동안 0이 될 수 있습니다.'
          : 'Average = initial INVITEs divided by pool duration in seconds. The last sample can be zero while calls finish.'}
      </p>
      {baseline && previous?.lastFailedCallId && <FailedCallLink run={baseline} callId={previous.lastFailedCallId} />}
      {latest?.lastFailedCallId && <FailedCallLink run={current} callId={latest.lastFailedCallId} />}
    </section>
  );
}
