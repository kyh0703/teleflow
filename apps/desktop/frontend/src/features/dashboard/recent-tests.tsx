import { Link } from '@tanstack/react-router';
import { CircleCheck, CirclePause, CircleX, Logs } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { RecentRun } from '../../../bindings/teleflow/internal/app/execution/testhistory/models';

export const verdictTiles = [
  { key: 'passed', icon: CircleCheck, tone: 'text-[var(--flow-success-text)]', surface: 'bg-[var(--flow-success-bg)]' },
  { key: 'failed', icon: CircleX, tone: 'text-destructive', surface: 'bg-[var(--flow-failure-bg)]' },
  { key: 'stopped', icon: CirclePause, tone: 'text-muted-foreground', surface: 'bg-muted' },
] as const;

export function verdictOf(run: RecentRun) {
  return run.execution === 'stopped' ? 'stopped' : run.passed ? 'passed' : 'failed';
}

export function TestLogButton({ testRunId }: { testRunId: number }) {
  const { messages } = useI18n();
  const label = formatMessage(messages.workspace.openLog, { id: testRunId });
  return <Button type="button" size="icon-sm" variant="ghost" title={label} aria-label={label} onClick={() => openRunLog({ testRunId })}>
    <Logs aria-hidden="true" />
  </Button>;
}

export function RecentTests({ runs, labelledBy }: { runs: RecentRun[]; labelledBy: string }) {
  const { messages, locale } = useI18n();
  const copy = messages.flowHome;
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const reading = (value: number | null, unit = '') => value == null ? '—' : `${number.format(value)}${unit}`;
  return <div className="@container/results min-w-0 border-t border-border">
    <table aria-labelledby={labelledBy} className="w-full table-fixed text-left text-sm tabular-nums">
      <thead className="border-b text-xs text-muted-foreground [&_th]:px-2 [&_th]:py-2 [&_th]:font-medium">
        <tr><th scope="col">{copy.scenario}</th><th scope="col" className="w-24">{copy.verdict}</th>
          <th scope="col" className="hidden w-24 text-right @min-[29rem]/results:table-cell">ASR</th>
          <th scope="col" className="hidden w-24 text-right @min-[36rem]/results:table-cell">p95</th>
          <th scope="col" className="hidden w-24 text-right @min-[42rem]/results:table-cell" title={messages.scenarioTest.mos}>{copy.mos}</th>
          <th scope="col" className="w-16 text-center">{messages.runLogs.logs}</th></tr>
      </thead>
      <tbody className="divide-y divide-border [&_td]:px-2 [&_td]:py-2">
        {runs.map((run) => {
          const status = verdictOf(run);
          const { icon: Icon, tone } = verdictTiles.find(({ key }) => key === status)!;
          return <tr key={run.id} className="hover:bg-muted focus-within:bg-muted">
            <th scope="row" className="px-2 py-2 font-medium">
              <Link to="/flow/$id" params={{ id: run.scenarioId }} search={{ name: run.scenarioName, testRun: run.id }} title={run.scenarioName}
                className="block min-h-6 truncate rounded-sm leading-6 hover:text-[var(--accent-text)] hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                {run.scenarioName}
              </Link>
              <div className="flex gap-2 text-xs font-normal text-muted-foreground">
                #{run.id}<time className="truncate" dateTime={new Date(run.finishedAt).toISOString()}>{date.format(run.finishedAt)}</time>
              </div>
            </th>
            <td><span className={cn('inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap', tone)}>
              <Icon aria-hidden="true" className="size-3.5" />{messages.scenarioTest[status]}
            </span></td>
            <td className="hidden text-right @min-[29rem]/results:table-cell">{reading(run.asr, '%')}</td>
            <td className="hidden text-right @min-[36rem]/results:table-cell">{reading(run.p95, ' ms')}</td>
            <td className="hidden text-right @min-[42rem]/results:table-cell">{reading(run.mos)}</td>
            <td className="text-center"><TestLogButton testRunId={run.id} /></td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}
