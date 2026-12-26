import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CallCheckResults } from '@/features/execution/components/scenario-test-rules';
import { gateUnit } from '@/features/execution/components/gate-unit';
import { formatRegisterProfileError } from '@/features/register-profiles/api';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { Step } from '../../../../bindings/teleflow/internal/app/execution/testsuite/models';

const stepTones = {
  running: 'border-primary/30 text-[var(--accent-text)]',
  passed: 'border-emerald-600/30 text-emerald-700 dark:text-emerald-300',
  failed: 'border-destructive/30 text-destructive',
  error: 'border-destructive/30 text-destructive',
};

export function OrderedScenarioName({ index, name }: { index: number; name: string }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <span aria-hidden="true" className="grid min-w-5 shrink-0 place-items-center rounded-sm bg-muted px-1 text-xs leading-5 font-medium tabular-nums">{index + 1}</span>
      <span className="min-w-0 text-sm font-medium break-words">{name}</span>
    </div>
  );
}

export function SuiteResults({ selection, steps, onOpenLogs }: {
  selection: readonly { id: string; name: string }[];
  steps: readonly (Step | undefined)[];
  onOpenLogs?: (runId: string) => void;
}) {
  const { locale, messages } = useI18n();
  const copy = messages.scenarioTree.suite;
  return (
    <Table aria-label={copy.results} className="min-w-[39rem] table-fixed">
      <TableHeader>
        <TableRow className="bg-muted/35 text-xs">
          <TableHead scope="col">{copy.scenarioColumn}</TableHead>
          <TableHead scope="col" className="w-24">{copy.statusColumn}</TableHead>
          <TableHead scope="col" className="w-20 text-right">ASR</TableHead>
          <TableHead scope="col" className="w-24 text-right">p95</TableHead>
          <TableHead scope="col" className="w-32 text-center">{copy.logsColumn}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {selection.map(({ id, name }, index) => {
          const step = steps[index];
          const state = (step?.state ?? 'queued') as keyof typeof copy.states;
          const result = step?.outcome?.result;
          const metrics = result?.metrics;
          const error = step?.error || result?.error;
          const historyError = step?.outcome?.historyError;
          const logRunId = step?.outcome?.logRunId;
          return (
            <TableRow key={id} aria-live="polite" aria-atomic="true" className="text-xs [&>td]:align-top">
              <TableCell className="space-y-2 wrap-anywhere">
                <OrderedScenarioName index={index} name={name} />
                {error && <p className="pl-7 text-destructive">{formatRegisterProfileError(error, messages.registerProfiles.errors)}</p>}
                {state === 'failed' && result && <SuiteFailureDetails result={result} />}
                {result && <CallCheckResults checks={result.callChecks} stopped={state === 'stopped'} className="ml-7" />}
                {historyError && <p className="pl-7 text-destructive">{messages.scenarioTest.historySaveError}: {historyError}</p>}
              </TableCell>
              <TableCell>
                <span className={cn('inline-block rounded-sm border border-border px-2 py-0.5 font-semibold',
                  stepTones[state as keyof typeof stepTones] ?? 'text-muted-foreground')}>{copy.states[state]}</span>
              </TableCell>
              <TableCell className="text-right leading-5 tabular-nums">
                {metrics?.asr == null ? '—' : `${metrics.asr.toLocaleString(locale, { maximumFractionDigits: 2 })}%`}
              </TableCell>
              <TableCell className="text-right leading-5 tabular-nums">
                {metrics?.p95 == null ? '—' : `${metrics.p95.toLocaleString(locale, { maximumFractionDigits: 2 })} ms`}
              </TableCell>
              <TableCell className="text-center">
                {onOpenLogs && logRunId ? (
                  <Button type="button" size="xs" variant="outline" onClick={() => onOpenLogs(logRunId)}>{messages.runLogs.openRun}</Button>
                ) : '—'}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function SuiteFailureDetails({ result }: { result: NonNullable<Step['outcome']>['result'] }) {
  const { locale, messages } = useI18n();
  const copy = messages.scenarioTest;
  const checks = (result.checks ?? []).filter(({ passed }) => !passed);
  const gates = (result.gates ?? []).filter(({ passed }) => !passed);
  if (!checks.length && !gates.length) return null;

  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
  return (
    <ul aria-label={copy.notMet} className="ml-7 space-y-1 border-l-2 border-destructive/35 pl-2 text-xs">
      {checks.map((check, index) => (
        <li key={`check-${index}`} className="flex flex-wrap items-baseline gap-x-2">
          <code className="font-semibold">{check.method} {check.code}</code>
          <span className="text-muted-foreground">{copy.observed}: {check.observedCodes?.length ? check.observedCodes.join(', ') : copy.noResponse}</span>
        </li>
      ))}
      {gates.map((gate, index) => {
        const unit = gateUnit(gate.metric);
        return (
          <li key={`gate-${index}`}>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <code className="font-semibold">{gate.metric}{gate.operator}{number.format(gate.limit)}{unit}</code>
              <span className="text-muted-foreground">{copy.observed}: {gate.actual == null ? copy.noSamples : `${number.format(gate.actual)}${unit}`}</span>
            </div>
            {gate.reason && <p className="text-muted-foreground break-words">{gate.reason}</p>}
          </li>
        );
      })}
    </ul>
  );
}
