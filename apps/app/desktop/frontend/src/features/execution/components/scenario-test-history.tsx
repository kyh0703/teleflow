import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeftRight, ChartNoAxesCombined, GitCompareArrows, Pin, PinOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { SelectField, SelectOption } from '@/components/ui/select';
import { TableCell, TableHead, TableRow } from '@/components/ui/table';
import { useI18n } from '@/lib/i18n/provider';
import { formatMessage } from '@/lib/i18n/messages';
import type { Page, Run } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { SetScenarioTestBaseline } from '../../../../bindings/teleflow/apps/app/desktop/app';
import { FailureDiagnosis } from './failure-diagnosis';
import { ComparisonTable, PoolComparison } from './load-comparison';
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
  const describeRun = (run: Run) => `#${run.id} · ${date.format(run.finishedAt)} · ${copy[runStatus(run)]}`;
  const swap = locale === 'ko' ? '기준 실행과 선택 실행 맞바꾸기' : 'Swap baseline and selected runs';
  return (
    <section aria-label={copy.historyTitle} className="@container/history mx-auto grid min-w-0 max-w-[86rem] grid-cols-1 gap-4">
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
          <div className="grid grid-cols-1 items-end gap-2 @min-[36rem]/history:grid-cols-[1fr_auto_1fr]">
            <label htmlFor={baselineSelect} className="grid min-w-0 gap-1 text-sm font-medium">
              {copy.baselineRun}
              <SelectField id={baselineSelect} className="min-w-0 bg-card px-2 text-xs" value={baselineId} disabled={savingPin || runOptions.length < 2}
                onValueChange={value => setBaselineId(Number(value))}>
                {baselineId === 0 && <SelectOption value={0}>{copy.noBaseline}</SelectOption>}
                {runOptions.map((run) => <SelectOption key={run.id} value={run.id} disabled={run.id === currentId}>{describeRun(run)}</SelectOption>)}
              </SelectField>
            </label>
            <Button className="justify-self-center" type="button" variant="outline" size="icon" aria-label={swap} title={swap}
              disabled={!baseline || savingPin} onClick={() => {
                setCurrentId(baselineId);
                setBaselineId(currentId);
              }}>
              <ArrowLeftRight className="rotate-90 @min-[36rem]/history:rotate-0" aria-hidden="true" />
            </Button>
            <label htmlFor={currentSelect} className="grid min-w-0 gap-1 text-sm font-medium">
              {copy.currentRun}
              <SelectField id={currentSelect} className="min-w-0 bg-card px-2 text-xs" value={currentId} disabled={savingPin} onValueChange={value => {
                const selected = Number(value);
                setCurrentId(selected);
                if (pinnedBaseline?.id === currentId) setBaselineId(preferredBaseline(runs, selected, pinnedBaseline));
              }}>
                {runOptions.map((run) => <SelectOption key={run.id} value={run.id} disabled={run.id === baselineId}>{describeRun(run)}</SelectOption>)}
              </SelectField>
            </label>
          </div>
          <FailureDiagnosis key={current.id} verdict={current.verdict} log={{ testRunId: current.id }} />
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

function RunBadge({ run }: { run?: Run }) {
  const { messages } = useI18n();
  if (!run) return <>—</>;
  const status = runStatus(run);
  return (
    <Badge variant="secondary" className={status === 'stopped' ? 'text-muted-foreground' : status === 'passed'
      ? 'bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]' : 'bg-[var(--flow-failure-bg)] text-destructive'}>
      {messages.scenarioTest[status]}
    </Badge>
  );
}

function duration(run?: Run) {
  if (!run?.startedAt || run.finishedAt < run.startedAt) return null;
  return (run.finishedAt - run.startedAt) / 1000;
}

function RunComparison({ baseline, current }: { baseline?: Run; current: Run }) {
  const { locale, messages } = useI18n();
  const copy = messages.scenarioTest;
  const before = baseline?.verdict.metrics;
  const now = current.verdict.metrics;
  const rules = runRules(current);
  const baselineRules = baseline ? runRules(baseline) : [];
  const changed = baseline && (baseline.revision !== current.revision ||
    JSON.stringify(baselineRules) !== JSON.stringify(rules) ||
    JSON.stringify(callRuleNames(baseline)) !== JSON.stringify(callRuleNames(current)));
  return (
    <>
      {changed && <p role="status" className="rounded-md border border-border px-3 py-2 text-xs text-muted-foreground">{copy.historyChanged}</p>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,32rem),1fr))] items-start gap-4">
        <section className="grid min-w-0 grid-cols-1 gap-2">
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold">
              <ChartNoAxesCombined className="size-4 text-[var(--accent-text)]" aria-hidden="true" />{copy.historyCompare}
            </h3>
            {baseline && (
              <Button type="button" size="sm" variant="outline" onClick={() => void compareRunLogs({ baseTestRunId: baseline.id, otherTestRunId: current.id })}>
                <GitCompareArrows aria-hidden="true" />{messages.runLogs.compareLadders}
              </Button>
            )}
          </div>
          <ComparisonTable title={copy.historyCompare} baseline={baseline} current={current} rows={[
            { label: copy.historyAttempts, old: before?.attempted, next: now.attempted },
            { label: locale === 'ko' ? '응답 통화' : 'Answered calls', old: before?.answered, next: now.answered },
            { label: 'ASR', old: before?.asr, next: now.asr, unit: '%', better: 'higher' },
            { label: locale === 'ko' ? 'SIP 응답 p95' : 'SIP response p95', old: before?.p95, next: now.p95, unit: ' ms', better: 'lower' },
            { label: copy.historySIPProblems, old: before?.sipMessages ? before.sipProblems : null, next: now.sipMessages ? now.sipProblems : null, better: 'lower' },
            { label: copy.loss, old: before?.rtp?.lossPercent, next: now.rtp?.lossPercent, unit: '%', better: 'lower' },
            { label: copy.jitter, old: before?.rtp?.jitterMs, next: now.rtp?.jitterMs, unit: ' ms', better: 'lower' },
            { label: copy.mos, old: before?.rtp?.mos, next: now.rtp?.mos, better: 'higher' },
            { label: copy.historyDuration, old: duration(baseline), next: duration(current), unit: ' s' },
          ]}>
            <TableRow>
              <TableHead scope="row">{copy.result}</TableHead>
              <TableCell><RunBadge run={baseline} /></TableCell>
              <TableCell><RunBadge run={current} /></TableCell>
              <TableCell>—</TableCell>
            </TableRow>
          </ComparisonTable>
          <p className="text-xs leading-5 text-muted-foreground">
            {locale === 'ko' ? '변화는 선택 실행에서 기준 실행을 뺀 값입니다. 측정값이 없으면 —로 표시합니다.'
              : 'Change = selected minus baseline. A dash means no measurement is available.'}
          </p>
        </section>
        <PoolComparison baseline={baseline} current={current} />
      </div>
      <Disclosure className="rounded-md border border-border px-3 py-2 text-xs" triggerClassName="font-medium" title={copy.historyRules}>
        {baseline && <RunCheckEvidence label={copy.baselineRun} run={baseline} rules={baselineRules} />}
        <RunCheckEvidence label={copy.currentRun} run={current} rules={rules} />
      </Disclosure>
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
