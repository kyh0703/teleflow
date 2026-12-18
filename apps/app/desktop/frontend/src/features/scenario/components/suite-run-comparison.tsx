import { useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import type { SuiteRunSnapshot, SuiteScenarioSnapshot } from './suite-storage';
import { saveComparisonReport } from './suite-comparison-report';

export function SuiteRunComparison({ runs, name }: { runs: readonly SuiteRunSnapshot[]; name: string }) {
  const { locale, messages } = useI18n();
  const copy = messages.scenarioTree.suite;
  const test = messages.scenarioTest;
  const [currentId, setCurrentId] = useState(runs[0]?.id);
  const [baselineId, setBaselineId] = useState(runs[1]?.id);
  const tableRef = useRef<HTMLTableElement>(null);
  const [exportState, setExportState] = useState<'saving' | 'saved' | 'error'>();
  const current = runs.find(({ id }) => id === currentId);
  const baseline = runs.find(({ id }) => id === baselineId);
  if (!current) return <p className="p-4 text-sm text-muted-foreground">{copy.noSuiteRuns}</p>;

  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium' });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const options = runs.map((run, index) => ({
    id: run.id,
    label: `#${runs.length - index} · ${date.format(run.finishedAt)}${run.stopped ? ` · ${copy.states.stopped}` : ''}`,
  }));
  const oldById = new Map(baseline?.scenarios.map((item, index) => [item.id, { item, index }]));
  const newById = new Map(current.scenarios.map((item, index) => [item.id, { item, index }]));
  const scenarioIds = new Set([...newById.keys(), ...oldById.keys()]);
  const configurationChanged = baseline && (baseline.scenarios.length !== current.scenarios.length ||
    current.scenarios.some((item, index) => {
      const previous = baseline.scenarios[index];
      return previous.id !== item.id || !sameChecks(previous, item);
    }));

  function selectCurrentRun(id: string) {
    setCurrentId(id);
    if (baselineId === id || !baselineId) {
      setBaselineId(runs[runs.findIndex((run) => run.id === id) + 1]?.id);
    }
  }

  async function exportReport() {
    if (!baseline || !current || !tableRef.current || exportState === 'saving') return;
    setExportState('saving');
    try {
      const result = await saveComparisonReport(tableRef.current, {
        locale,
        title: `${copy.suiteComparison} · ${name}`,
        baseline: `${test.baselineRun}: ${options.find(({ id }) => id === baseline.id)?.label ?? ''}`,
        current: `${test.currentRun}: ${options.find(({ id }) => id === current.id)?.label ?? ''}`,
        warning: configurationChanged ? copy.suiteConditionsChanged : undefined,
      });
      setExportState(result === 'saved' ? 'saved' : undefined);
    } catch {
      setExportState('error');
    }
  }
  const select = 'h-8 min-w-0 bg-background px-2 font-normal';

  function cell(entry: { item: SuiteScenarioSnapshot; index: number } | undefined, changed: boolean) {
    if (!entry) return <span aria-label={copy.notInRun}>—</span>;
    const { item, index } = entry;
    const metrics = [
      ['ASR', item.asr, '%'], ['p95', item.p95, ' ms'],
      [test.loss, item.loss, '%'], [test.jitter, item.jitter, ' ms'], [test.mos, item.mos, ''],
    ] as const;
    return (
      <div className="space-y-1">
        <p className="font-medium"><span className="mr-2 text-muted-foreground">#{index + 1}</span>{copy.states[item.state]}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 text-xs text-muted-foreground tabular-nums">
          {metrics.map(([label, value, unit]) => (
            <div key={label} className="contents"><dt>{label}</dt><dd>{value == null ? '—' : `${number.format(value)}${unit}`}</dd></div>
          ))}
        </dl>
        <code hidden={!changed} className="break-words text-xs text-muted-foreground">{[...item.expectations, item.gate].filter(Boolean).join(' · ') || '—'}</code>
      </div>
    );
  }

  return (
    <section className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 text-sm font-semibold break-words">{copy.compareRuns} · {name}</h3>
        <Button type="button" size="sm" variant="outline" disabled={!baseline || exportState === 'saving'} onClick={() => void exportReport()}>
          <Download aria-hidden="true" /> {test.exportReport}
        </Button>
      </div>
      {exportState === 'saved' && <p role="status" className="text-xs text-muted-foreground">{test.reportSaved}</p>}
      {exportState === 'error' && <p role="alert" className="text-xs text-destructive">{copy.suiteReportFailed}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1 text-xs font-medium">
          {test.baselineRun}
          <SelectField className={select} aria-label={test.baselineRun} value={baseline?.id ?? ''}
            disabled={runs.length < 2 || exportState === 'saving'} onValueChange={(id) => {
              setBaselineId(id);
              setExportState(undefined);
            }}>
            {!baseline && <SelectOption value="">{runs.length > 1 ? copy.chooseSuiteBaseline : '—'}</SelectOption>}
            {options.map((option) => option.id !== current.id && <SelectOption key={option.id} value={option.id}>{option.label}</SelectOption>)}
          </SelectField>
        </label>
        <label className="grid min-w-0 gap-1 text-xs font-medium">
          {test.currentRun}
          <SelectField className={select} aria-label={test.currentRun} value={current.id}
            disabled={exportState === 'saving'} onValueChange={(id) => {
              selectCurrentRun(id);
              setExportState(undefined);
            }}>
            {options.map((option) => <SelectOption key={option.id} value={option.id}>{option.label}</SelectOption>)}
          </SelectField>
        </label>
      </div>
      {runs.length === 1 && <p className="text-xs text-muted-foreground">{copy.needAnotherRun}</p>}
      {configurationChanged && <p role="status" className="rounded-md border border-border px-3 py-2 text-xs">{copy.suiteConditionsChanged}</p>}
      <div className="overflow-x-auto rounded-md border border-border">
        <table ref={tableRef} aria-label={copy.suiteComparison} className="w-full table-fixed text-left text-sm [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr><th scope="col">{copy.scenarioColumn}</th><th scope="col">{test.baselineRun}</th><th scope="col">{test.currentRun}</th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {[...scenarioIds].map((id) => {
              const before = oldById.get(id);
              const after = newById.get(id);
              const changed = Boolean(before && after && !sameChecks(before.item, after.item));
              return <tr key={id} className="align-top">
                <th scope="row" className="font-medium break-words">{after?.item.name ?? before?.item.name}</th>
                <td>{cell(before, changed)}</td><td>{cell(after, changed)}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function sameChecks(before: SuiteScenarioSnapshot, after: SuiteScenarioSnapshot) {
  return before.gate === after.gate && before.expectations.length === after.expectations.length &&
    before.expectations.every((rule, index) => rule === after.expectations[index]);
}
