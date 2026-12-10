import { useEffect, useId, useRef, useState } from 'react';
import { Pin, PinOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { formatMessage } from '@/lib/i18n/messages';
import type { Page, Run } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { SetScenarioTestBaseline } from '../../../../bindings/teleflow/apps/desktop/app';
import { CallCheckResults } from './scenario-test-rules';
import { compareRunLogs, openRunLog } from '@/features/logs/store/run-log-store';

interface Props {
  scenarioId: string;
  initialRunId?: number;
  listRuns: (scenarioId: string, before: number) => Promise<Page>;
}

export function ScenarioTestHistory({ scenarioId, initialRunId, listRuns }: Props) {
  const { locale, messages } = useI18n();
  const copy = messages.scenarioTest;
  const [runs, setRuns] = useState<Run[]>([]);
  const [nextBefore, setNextBefore] = useState(0);
  const [currentId, setCurrentId] = useState(0);
  const [baselineId, setBaselineId] = useState(0);
  const [pinnedBaseline, setPinnedBaseline] = useState<Run | null>(null);
  const [savingPin, setSavingPin] = useState(false);
  const [pinError, setPinError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  const currentSelect = useId();
  const baselineSelect = useId();

  useEffect(() => {
    const request = ++generation.current;
    setRuns([]);
    setLoading(true);
    setError(false);
    setPinnedBaseline(null);
    setSavingPin(false);
    setPinError(false);
    void listRuns(scenarioId, initialRunId === undefined ? 0 : initialRunId + 1).then((page) => {
      if (generation.current !== request) return;
      setRuns(page.runs);
      setNextBefore(page.nextBefore);
      const firstId = page.runs[0]?.id;
      const matched = initialRunId === undefined || firstId === initialRunId;
      const saved = page.pinnedBaseline ?? null;
      setPinnedBaseline(saved);
      setCurrentId(matched ? firstId ?? 0 : 0);
      setBaselineId(matched ? preferredBaseline(page.runs, firstId ?? 0, saved) : 0);
    }).catch(() => {
      if (generation.current === request) setError(true);
    }).finally(() => {
      if (generation.current === request) setLoading(false);
    });
    return () => { generation.current++; };
  }, [initialRunId, listRuns, reload, scenarioId]);

  async function loadOlder() {
    if (!nextBefore || loading) return;
    const request = ++generation.current;
    setLoading(true);
    setError(false);
    try {
      const page = await listRuns(scenarioId, nextBefore);
      if (generation.current !== request) return;
      setRuns((current) => [...current, ...page.runs]);
      setNextBefore(page.nextBefore);
    } catch {
      if (generation.current === request) setError(true);
    } finally {
      if (generation.current === request) setLoading(false);
    }
  }

  const runOptions = pinnedBaseline && !runs.some((run) => run.id === pinnedBaseline.id) ? [...runs, pinnedBaseline] : runs;
  const current = runOptions.find((run) => run.id === currentId);
  const baseline = runOptions.find((run) => run.id === baselineId);
  const canPin = current?.verdict.passed && current.verdict.execution === 'completed' && current.id !== pinnedBaseline?.id;

  async function savePin(run: Run | null) {
    const request = generation.current;
    setSavingPin(true);
    setPinError(false);
    try {
      await SetScenarioTestBaseline(scenarioId, run?.id ?? 0);
      if (request !== generation.current) return;
      const selectedId = run?.id === currentId || runs.some(({ id }) => id === currentId) ? currentId : runs[0]?.id ?? 0;
      setPinnedBaseline(run);
      setCurrentId(selectedId);
      setBaselineId(preferredBaseline(runs, selectedId, run));
    } catch {
      if (request === generation.current) setPinError(true);
    } finally {
      if (request === generation.current) setSavingPin(false);
    }
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' });
  const statuses = { passed: copy.passed, failed: copy.failed, stopped: copy.stopped };
  const describeRun = (run: Run) => `#${run.id} · ${date.format(run.finishedAt)} · ${statuses[runStatus(run)]}`;
  return (
    <section aria-label={copy.historyTitle} className="grid gap-4">
      {!current && <p role="status" className="text-sm text-muted-foreground">{loading ? copy.historyLoading : error ? copy.historyError : initialRunId ? copy.historyMissingRun : copy.historyEmpty}</p>}
      {error && !current && <Button variant="outline" size="sm" onClick={() => setReload((value) => value + 1)}>{copy.historyRetry}</Button>}
      {current && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 p-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                {pinnedBaseline ? formatMessage(copy.historyPinnedRun, { id: String(pinnedBaseline.id) }) : copy.historyNoPin}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {pinnedBaseline && baseline?.id === pinnedBaseline.id ? copy.historyUsingPin
                  : pinnedBaseline ? copy.historyNotUsingPin : copy.historyPinHint}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => openRunLog({ testRunId: current.id })}>{messages.runLogs.openRun}</Button>
              <Button type="button" variant="outline" size="sm" disabled={!canPin || savingPin || loading} onClick={() => void savePin(current)}>
                <Pin aria-hidden="true" /> {copy.historyPinAction}
              </Button>
              {pinnedBaseline && (
                <Button type="button" variant="ghost" size="sm" disabled={savingPin || loading} onClick={() => void savePin(null)}>
                  <PinOff aria-hidden="true" /> {copy.historyUnpinAction}
                </Button>
              )}
            </div>
          </div>
          {pinError && <p role="alert" className="text-sm text-destructive">{copy.historyPinError}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            <label htmlFor={baselineSelect} className="grid gap-1 text-sm font-medium">
              {copy.baselineRun}
              <select id={baselineSelect} value={baselineId} onChange={(event) => setBaselineId(Number(event.target.value))}
                className="min-w-0 rounded-md border border-input bg-background px-2 py-2 text-xs" disabled={savingPin || runOptions.length < 2}>
                {baselineId === 0 && <option value={0}>{copy.noBaseline}</option>}
                {runOptions.map((run) => <option key={run.id} value={run.id} disabled={run.id === currentId}>{describeRun(run)}</option>)}
              </select>
            </label>
            <label htmlFor={currentSelect} className="grid gap-1 text-sm font-medium">
              {copy.currentRun}
              <select id={currentSelect} value={currentId} onChange={(event) => {
                const selected = Number(event.target.value);
                setCurrentId(selected);
                if (pinnedBaseline?.id === currentId) setBaselineId(preferredBaseline(runs, selected, pinnedBaseline));
              }} className="min-w-0 rounded-md border border-input bg-background px-2 py-2 text-xs" disabled={savingPin}>
                {runOptions.map((run) => <option key={run.id} value={run.id} disabled={run.id === baselineId}>{describeRun(run)}</option>)}
              </select>
            </label>
          </div>
          <RunComparison baseline={baseline} current={current} />
          {error && <p role="alert" className="text-sm text-destructive">{copy.historyError}</p>}
          {nextBefore > 0 && <Button variant="outline" size="sm" disabled={loading || savingPin} onClick={() => void loadOlder()}>{loading ? copy.historyLoading : copy.olderRuns}</Button>}
        </>
      )}
    </section>
  );
}

function preferredBaseline(runs: Run[], currentId: number, pinned: Run | null): number {
  if (pinned && pinned.id !== currentId) return pinned.id;
  const currentIndex = runs.findIndex(({ id }) => id === currentId);
  return runs[currentIndex + 1]?.id ?? 0;
}

function runStatus(run: Run): 'passed' | 'failed' | 'stopped' {
  if (run.verdict.execution === 'stopped') return 'stopped';
  return run.verdict.passed ? 'passed' : 'failed';
}

function runRules(run: Run): string[] {
  return [
    ...(run.verdict.checks ?? []).map(({ method, code }) => `${method}=${code}`),
    ...(run.verdict.gates ?? []).map(({ metric, operator, limit }) => `${metric}${operator}${limit}`),
  ].sort();
}

function callRuleNames(run: Run): string[] {
  return (run.verdict.callChecks ?? []).map(({ rule }) => rule).sort();
}

function RunComparison({ baseline, current }: { baseline?: Run; current: Run }) {
  const { locale, messages } = useI18n();
  const copy = messages.scenarioTest;
  const before = baseline?.verdict.metrics;
  const now = current.verdict.metrics;
  const usual = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const signed = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const rows = [
    { label: copy.historyAttempts, old: before?.attempted, next: now.attempted, unit: '' },
    { label: 'ASR', old: before?.asr, next: now.asr, unit: '%', deltaUnit: ' pp' },
    { label: 'p95', old: before?.p95, next: now.p95, unit: ' ms' },
    { label: copy.historySIPProblems, old: before?.sipMessages ? before.sipProblems : null, next: now.sipMessages ? now.sipProblems : null, unit: '' },
    { label: copy.loss, old: before?.rtp?.lossPercent, next: now.rtp?.lossPercent, unit: '%', deltaUnit: ' pp' },
    { label: copy.jitter, old: before?.rtp?.jitterMs, next: now.rtp?.jitterMs, unit: ' ms' },
    { label: copy.mos, old: before?.rtp?.mos, next: now.rtp?.mos, unit: '' },
    { label: copy.historyDuration, old: baseline ? (baseline.finishedAt - baseline.startedAt) / 1000 : null, next: (current.finishedAt - current.startedAt) / 1000, unit: ' s' },
  ];
  const statuses = { passed: copy.passed, failed: copy.failed, stopped: copy.stopped };
  const rules = runRules(current);
  const baselineRules = baseline ? runRules(baseline) : [];
  const changed = baseline && (baseline.revision !== current.revision ||
    JSON.stringify(baselineRules) !== JSON.stringify(rules) ||
    JSON.stringify(callRuleNames(baseline)) !== JSON.stringify(callRuleNames(current)));
  return (
    <>
      {baseline && <div><Button size="sm" variant="outline" onClick={() => void compareRunLogs({ baseTestRunId: baseline.id, otherTestRunId: current.id })}>{messages.runLogs.compareLadders}</Button></div>}
      {changed && <p role="status" className="rounded-md border border-border px-3 py-2 text-xs text-muted-foreground">{copy.historyChanged}</p>}
      <div className="overflow-x-auto rounded-md border border-border bg-card">
        <table aria-label={copy.historyCompare} className="w-full text-left text-sm tabular-nums [&_td]:whitespace-nowrap [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr><th scope="col">{copy.historyMetric}</th><th scope="col">{copy.baselineRun}</th><th scope="col">{copy.currentRun}</th><th scope="col">{copy.historyChange}</th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            <tr><th scope="row" className="font-medium">{copy.result}</th><td>{baseline ? statuses[runStatus(baseline)] : '—'}</td><td>{statuses[runStatus(current)]}</td><td>—</td></tr>
            {rows.map(({ label, old, next, unit, deltaUnit }) => (
              <tr key={label}><th scope="row" className="font-medium">{label}</th>
                <td>{old == null ? '—' : `${usual.format(old)}${unit}`}</td>
                <td>{next == null ? '—' : `${usual.format(next)}${unit}`}</td>
                <td>{old == null || next == null ? '—' : `${signed.format(next - old)}${deltaUnit ?? unit}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="rounded-md border border-border px-3 py-2 text-xs">
        <summary className="cursor-pointer font-medium">{copy.historyRules}</summary>
        {baseline && <RunCheckEvidence label={copy.baselineRun} run={baseline} rules={baselineRules} />}
        <RunCheckEvidence label={copy.currentRun} run={current} rules={rules} />
      </details>
    </>
  );
}

function RunCheckEvidence({ label, run, rules }: { label: string; run: Run; rules: readonly string[] }) {
  const { callChecks, execution } = run.verdict;
  return (
    <div className="mt-2 space-y-1">
      <p className="break-words"><strong>{label}:</strong>{rules.length
        ? <> <code>{rules.join(', ')}</code></>
        : !callChecks?.length && ' —'}</p>
      <CallCheckResults checks={callChecks} stopped={execution === 'stopped'} />
    </div>
  );
}
