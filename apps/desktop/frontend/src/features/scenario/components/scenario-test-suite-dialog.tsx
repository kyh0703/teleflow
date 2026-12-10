import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Content as DialogBody } from '@radix-ui/react-dialog';
import { Events } from '@wailsio/runtime';
import { FlaskConical, ListChecks, Play, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { CallCheckResults, ScenarioTestRuleHint } from '@/features/execution/components/scenario-test-rules';
import { useBuiltInChecks } from '@/features/execution/hooks/use-built-in-checks';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { RunScenarioTestSuite, StopScenarioTestSuite } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import type { Item, Step } from '../../../../bindings/teleflow/internal/app/execution/testsuite/models';
import type { ScenarioListItem } from '../hooks/use-scenario-api';
import { SuiteRunComparison } from './suite-run-comparison';
import { loadSavedSuites, loadSuiteRuns, recordSuiteRun, storeSavedSuites, type SavedSuite, type Selection, type SuiteRunSnapshot } from './suite-storage';
import { openRunLog } from '@/features/logs/store/run-log-store';

type SavedScenario = Pick<ScenarioListItem, 'id' | 'name'>;

type SuiteRun = { steps: readonly (Step | undefined)[] } & (
  | { id: string; phase: 'saving' | 'running' | 'stopping'; stopError?: string }
  | { phase: 'complete' | 'stopped' }
);

type SuiteStepEvent = { suiteId: string; index: number; step: Step };

const stepTones = {
  queued: 'text-muted-foreground',
  running: 'border-primary/30 text-[var(--accent-text)]',
  passed: 'border-emerald-600/30 text-emerald-700 dark:text-emerald-300',
  failed: 'border-destructive/30 text-destructive',
  error: 'border-destructive/30 text-destructive',
  stopped: 'text-muted-foreground',
  'not-run': 'text-muted-foreground',
};

export function ScenarioTestSuiteDialog({ scenarios, loading, engineRunning, persistFlowSession, verifyStoredEndpoints, onFinished }: {
  scenarios: readonly SavedScenario[];
  loading: boolean;
  engineRunning: boolean;
  persistFlowSession: () => Promise<boolean>;
  verifyStoredEndpoints: (selection: readonly SavedScenario[]) => Promise<void>;
  onFinished?: () => void;
}) {
  const { messages } = useI18n();
  const copy = messages.scenarioTree.suite;
  const builtInChecks = useBuiltInChecks();
  const starterTrigger = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<Selection[]>([]);
  const [run, setRun] = useState<SuiteRun | null>(null);
  const [setupError, setSetupError] = useState('');
  const [savedSuites, setSavedSuites] = useState<SavedSuite[] | null>(null);
  const [suiteId, setSuiteId] = useState('');
  const [suiteName, setSuiteName] = useState('');
  const [saveStatus, setSaveStatus] = useState('');
  const [comparison, setComparison] = useState<SuiteRunSnapshot[] | null>(null);
  const pending = run !== null && 'id' in run;
  const scenarioNames = useMemo(() => new Map(scenarios.map(({ id, name }) => [id, name])), [scenarios]);
  const starterSelection = useMemo(() => {
    const installed: Selection[] = [];
    if (builtInChecks) {
      for (const [id, expectations] of builtInChecks) {
        const name = scenarioNames.get(id);
        if (name !== undefined) installed.push({ id, name, expectations, gate: '', localOnly: true });
      }
    }
    return installed;
  }, [builtInChecks, scenarioNames]);
  const canUseStarterChecks = !loading && starterSelection.length > 0;
  const hasUnavailable = !loading && selection.some(({ id }) => !scenarioNames.has(id));
  const missingChecks = selection.some(({ expectations, gate }) => !expectations.trim() && !gate.trim());
  const canSave = !loading && selection.length > 0 && !missingChecks && !hasUnavailable;
  const canRun = !pending && canSave && !engineRunning;
  const error = pending ? run.stopError : setupError;

  useEffect(() => {
    if (!open) return;
    return Events.On('scenario:suite-step', ({ data }) => {
      const update = data as SuiteStepEvent;
      setRun((current) => {
        if (!current || !('id' in current) || current.id !== update.suiteId) return current;
        const steps = current.steps.slice();
        steps[update.index] = update.step;
        return { ...current, steps };
      });
    });
  }, [open]);

  function changeOpen(next: boolean) {
    if (!next && pending) return;
    setOpen(next);
    if (next) {
      try {
        setSavedSuites(loadSavedSuites());
      } catch {
        setSavedSuites(null);
        setSetupError(copy.loadSuitesFailed);
      }
    }
    if (!next) {
      setSelection([]);
      setRun(null);
      setSetupError('');
      setComparison(null);
      setSuiteId('');
      setSuiteName('');
      setSaveStatus('');
    }
  }

  function blockDismissal(event: Event) {
    if (pending) event.preventDefault();
  }

  function loadSuite(id: string, preset?: Selection[]) {
    const suite = savedSuites?.find((entry) => entry.id === id);
    setSuiteId(suite?.id ?? '');
    setSuiteName(suite?.name ?? '');
    setSelection(suite?.selection ?? preset ?? []);
    setSetupError('');
    setSaveStatus('');
  }

  function saveSuite() {
    const name = suiteName.trim();
    if (!savedSuites || !name || !canSave) return;
    setSaveStatus('');
    if (savedSuites.some((entry) => entry.id !== suiteId && entry.name.toLowerCase() === name.toLowerCase())) {
      setSetupError(copy.duplicateSuiteName);
      return;
    }
    const entry: SavedSuite = {
      id: suiteId || crypto.getRandomValues(new Uint32Array(2)).join('-'),
      name,
      selection: selection.map((item) => ({ ...item, name: scenarioNames.get(item.id) ?? item.name })),
    };
    const next = suiteId ? savedSuites.map((suite) => suite.id === suiteId ? entry : suite) : [...savedSuites, entry];
    try {
      storeSavedSuites(next);
    } catch {
      setSetupError(copy.storeSuiteFailed);
      return;
    }
    setSavedSuites(next);
    setSuiteId(entry.id);
    setSuiteName(name);
    setSetupError('');
    setSaveStatus(copy.suiteSaved);
  }

  function openComparison() {
    try {
      setComparison(loadSuiteRuns(suiteId));
    } catch {
      setSetupError(copy.loadComparisonsFailed);
    }
  }

  function toggleScenario(scenario: SavedScenario) {
    setSaveStatus('');
    setSelection((current) => {
      if (current.some(({ id }) => id === scenario.id)) {
        return current.filter(({ id }) => id !== scenario.id);
      }
      return [...current, {
        id: scenario.id, name: scenario.name, expectations: builtInChecks?.get(scenario.id) ?? 'INVITE=200', gate: '',
        ...(current.some(({ localOnly }) => localOnly) ? { localOnly: true } : {}),
      }];
    });
  }

  async function runSuite() {
    if (!canRun) return;
    const id = crypto.getRandomValues(new Uint32Array(2)).join('-');
    const initialRun: SuiteRun = { id, phase: 'saving', steps: [] };
    setRun(initialRun);
    setSaveStatus('');
    setSetupError('');
    try {
      if (!(await persistFlowSession())) {
        setRun(null);
        setSetupError(copy.saveFailed);
        return;
      }
      const selectedScenarios = selection.map(({ id, name }) => ({ id, name: scenarioNames.get(id) ?? name }));
      await verifyStoredEndpoints(selectedScenarios);
      const items: Item[] = selection.map(({ id, expectations, gate, localOnly }) => ({
        scenarioId: id,
        expectations: expectations.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
        gate: gate.trim(),
        ...(localOnly ? { localOnly: true } : {}),
      }));
      setRun({ ...initialRun, phase: 'running' });
      const summary = await RunScenarioTestSuite(id, items);
      setRun({ phase: summary.stopped ? 'stopped' : 'complete', steps: summary.results });
      if (suiteId) {
        try {
          recordSuiteRun(suiteId, summary, items, selectedScenarios);
        } catch {
          setSetupError(copy.storeComparisonFailed);
        }
      }
    } catch (cause) {
      setRun(null);
      setSetupError(formatMessage(copy.runFailed, { error: cause instanceof Error ? cause.message : String(cause) }));
      return;
    }
    onFinished?.();
  }

  async function stopSuite() {
    if (run?.phase !== 'running') return;
    const id = run.id;
    setRun((current) => current?.phase === 'running' && current.id === id
      ? { ...current, phase: 'stopping', stopError: undefined }
      : current);
    try {
      await StopScenarioTestSuite(id);
    } catch (cause) {
      const error = formatMessage(copy.stopFailed, { error: cause instanceof Error ? cause.message : String(cause) });
      setRun((current) => current?.phase === 'stopping' && current.id === id
        ? { ...current, phase: 'running', stopError: error }
        : current);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="ghost" className="border border-transparent text-xs text-muted-foreground hover:border-border hover:bg-card hover:text-foreground">
          <ListChecks aria-hidden="true" /> {copy.title}
        </Button>
      </DialogTrigger>
      {starterSelection.length > 0 && (
        <Button type="button" size="sm" variant="outline" className="text-xs" aria-haspopup="dialog" aria-expanded={open}
          disabled={!canUseStarterChecks} onClick={(event) => {
            starterTrigger.current = event.currentTarget;
            loadSuite('', starterSelection);
            changeOpen(true);
          }}>
          <FlaskConical aria-hidden="true" /> {copy.starterChecks}
        </Button>
      )}
      <DialogPortal>
        <DialogOverlay />
        <DialogBody
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-lg"
          onEscapeKeyDown={blockDismissal}
          onInteractOutside={blockDismissal}
          onCloseAutoFocus={(event) => {
            const trigger = starterTrigger.current;
            starterTrigger.current = null;
            if (trigger?.isConnected && !trigger.disabled) {
              event.preventDefault();
              trigger.focus();
            }
          }}
        >
          <header className="shrink-0 space-y-1.5 border-b border-border px-4 py-3">
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>{copy.description}</DialogDescription>
          </header>
          <div key={comparison ? 'comparison' : run ? 'results' : 'setup'} className="min-h-0 overflow-y-auto">
            {comparison ? <SuiteRunComparison runs={comparison} name={savedSuites?.find(({ id }) => id === suiteId)?.name ?? suiteName} /> :
              run ? <SuiteResults selection={selection.map((item) => ({ id: item.id, name: scenarioNames.get(item.id) ?? item.name }))} steps={run.steps} onOpenLogs={pending ? undefined : (runId) => { changeOpen(false); openRunLog({ runId }); }} /> : (
              <>
                {starterSelection.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-2">
                    <p className="text-xs text-muted-foreground">{copy.starterHint}</p>
                    <Button type="button" size="sm" variant="outline" disabled={!canUseStarterChecks} onClick={() => loadSuite('', starterSelection)}>
                      {copy.useStarterChecks}
                    </Button>
                  </div>
                )}
                {builtInChecks === null && (
                  <p role="status" className="border-b border-border px-4 py-2 text-xs text-muted-foreground">{messages.scenarioTest.defaultsUnavailable}</p>
                )}
                <div className="grid items-end gap-2 border-b border-border px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                  <label className="grid min-w-0 gap-1 text-xs font-medium">
                    {copy.savedSuites}
                    <select className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
                      value={suiteId} disabled={!savedSuites || loading} onChange={(event) => loadSuite(event.target.value)}>
                      <option value="">{copy.newSuite}</option>
                      {savedSuites?.map((suite) => <option key={suite.id} value={suite.id}>{suite.name}</option>)}
                    </select>
                  </label>
                  <label className="grid min-w-0 gap-1 text-xs font-medium">
                    {copy.suiteName}
                    <Input value={suiteName} disabled={!savedSuites} onChange={(event) => {
                      setSuiteName(event.target.value);
                      setSaveStatus('');
                    }} />
                  </label>
                  <Button type="button" size="sm" variant="outline" disabled={!savedSuites || !suiteName.trim() || !canSave} onClick={saveSuite}>
                    {suiteId ? copy.updateSuite : copy.saveSuite}
                  </Button>
                  {saveStatus && <p role="status" className="text-xs text-muted-foreground sm:col-span-full">{saveStatus}</p>}
                </div>
                <SuiteSetup scenarios={scenarios} scenarioNames={scenarioNames} loading={loading || builtInChecks === undefined} selection={selection}
                  onToggle={toggleScenario}
                  onChange={(id, field, value) => {
                    setSaveStatus('');
                    setSelection((current) => current.map((item) => item.id === id ? { ...item, [field]: value } : item));
                  }} />
              </>
            )}
          </div>
          <footer className="shrink-0 space-y-2 border-t border-border px-4 py-3">
            {error && <p role="alert" className="text-xs break-words text-destructive">{error}</p>}
            {!comparison && !run && (hasUnavailable || engineRunning || missingChecks) && (
              <p className="text-xs text-muted-foreground">{hasUnavailable ? copy.removeUnavailable : engineRunning ? copy.engineBusy : copy.missingChecks}</p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {!comparison && run && <span role="status" className="text-sm font-medium">{copy.phase[run.phase]}</span>}
              <div className="ml-auto flex flex-wrap gap-2">
                <DialogClose asChild>
                  <Button type="button" variant="outline" size="sm" disabled={pending}>{copy.close}</Button>
                </DialogClose>
                {comparison && <Button type="button" size="sm" onClick={() => setComparison(null)}>{copy.backFromComparison}</Button>}
                {!comparison && !pending && suiteId && (
                  <Button type="button" size="sm" variant="outline" onClick={openComparison}>{copy.compareRuns}</Button>
                )}
                {!comparison && !pending && <Button type="button" size="sm" disabled={!canRun} onClick={() => void runSuite()}>
                  <Play aria-hidden="true" /> {run ? copy.runAgain : copy.run}
                </Button>}
                {(run?.phase === 'running' || run?.phase === 'stopping') && (
                  <Button type="button" size="sm" variant="destructive" disabled={run.phase === 'stopping'} onClick={() => void stopSuite()}>
                    <Square aria-hidden="true" /> {copy.stop}
                  </Button>
                )}
                {!comparison && run && !pending && <Button type="button" size="sm" onClick={() => setRun(null)}>{copy.edit}</Button>}
              </div>
            </div>
          </footer>
        </DialogBody>
      </DialogPortal>
    </Dialog>
  );
}

function SuiteSetup({ scenarios, scenarioNames, loading, selection, onToggle, onChange }: {
  scenarios: readonly SavedScenario[];
  scenarioNames: ReadonlyMap<string, string>;
  loading: boolean;
  selection: readonly Selection[];
  onToggle: (scenario: SavedScenario) => void;
  onChange: (id: string, field: 'expectations' | 'gate', value: string) => void;
}) {
  const { messages } = useI18n();
  const { suite: copy, emptyState, loading: loadingText } = messages.scenarioTree;
  const test = messages.scenarioTest;
  const hintId = useId();
  const selectedIds = new Set<string>();
  for (const { id } of selection) selectedIds.add(id);

  return (
    <div className="grid sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
      <section className="min-w-0 self-start p-4 sm:sticky sm:top-0">
        <h3 className="text-sm font-semibold">{copy.savedScenarios}</h3>
        {loading || !scenarios.length ? (
          <p className="mt-2 text-xs text-muted-foreground">{loading ? loadingText : emptyState}</p>
        ) : (
          <ul role="list" aria-label={copy.savedScenarios} className="mt-2 max-h-[min(45dvh,24rem)] space-y-0.5 overflow-y-auto">
            {scenarios.map((scenario) => (
              <li key={scenario.id}>
                <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted has-checked:bg-primary/8">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={selectedIds.has(scenario.id)}
                    onChange={() => onToggle(scenario)} />
                  <span className="min-w-0 break-words">{scenario.name}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="min-w-0 border-t border-border p-4 sm:border-t-0 sm:border-l">
        <h3 className="text-sm font-semibold">{copy.runOrder}</h3>
        {selection.length ? <ScenarioTestRuleHint id={hintId} className="mt-1" /> : <p className="mt-1 text-xs text-muted-foreground">{copy.addHint}</p>}
        {selection.length > 0 && (
          <ol role="list" aria-label={copy.runOrder} className="mt-2 divide-y divide-border">
            {selection.map((scenario, index) => {
              const currentName = scenarioNames.get(scenario.id);
              const name = currentName ?? scenario.name;
              return (
                <li key={scenario.id} className="grid gap-2 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <OrderedScenarioName index={index} name={name} />
                    <Button type="button" size="icon-xs" variant="ghost" aria-label={formatMessage(copy.remove, { name })}
                      onClick={() => onToggle(scenario)}><X aria-hidden="true" /></Button>
                  </div>
                  {!loading && currentName === undefined && <p className="text-xs text-destructive">{copy.unavailableScenario}</p>}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="grid min-w-0 content-start gap-1 text-xs font-medium">
                      {test.expectations}
                      <textarea aria-label={`${test.expectations}: ${name}`} aria-describedby={hintId} rows={2} spellCheck={false} value={scenario.expectations}
                        className="w-full resize-y rounded-md border border-input bg-background px-2 py-1 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onChange={(event) => onChange(scenario.id, 'expectations', event.target.value)} />
                    </label>
                    <label className="grid min-w-0 content-start gap-1 text-xs font-medium">
                      {test.gates}
                      <Input aria-label={`${test.gates}: ${name}`} className="h-8 bg-background px-2 font-mono text-xs md:text-xs" spellCheck={false}
                        placeholder="asr>=99,p95<=300" value={scenario.gate} onChange={(event) => onChange(scenario.id, 'gate', event.target.value)} />
                    </label>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

function OrderedScenarioName({ index, name }: { index: number; name: string }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <span aria-hidden="true" className="grid min-w-5 shrink-0 place-items-center rounded-sm bg-muted px-1 text-xs leading-5 font-medium tabular-nums">{index + 1}</span>
      <span className="min-w-0 text-sm font-medium break-words">{name}</span>
    </div>
  );
}

function SuiteResults({ selection, steps, onOpenLogs }: { selection: readonly SavedScenario[]; steps: readonly (Step | undefined)[]; onOpenLogs?: (runId: string) => void }) {
  const { locale, messages } = useI18n();
  const copy = messages.scenarioTree.suite;
  return (
    <section className="p-4">
      <h3 className="text-sm font-semibold">{copy.results}</h3>
      <ol role="list" aria-label={copy.results} className="mt-2 divide-y divide-border rounded-md border border-border">
        {selection.map(({ id, name }, index) => {
          const step = steps[index];
          const state = (step?.state ?? 'queued') as keyof typeof stepTones;
          const result = step?.outcome?.result;
          const metrics = result?.metrics;
          const error = step?.error || result?.error;
          const historyError = step?.outcome?.historyError;
          return (
            <li key={id} aria-live="polite" aria-atomic="true" className="space-y-1 px-3 py-2">
              <div className="flex items-start justify-between gap-2">
                <OrderedScenarioName index={index} name={name} />
                <span className={cn('shrink-0 rounded-sm border border-border px-2 py-0.5 text-xs font-semibold', stepTones[state])}>{copy.states[state]}</span>
              </div>
              {metrics && (metrics.asr != null || metrics.p95 != null) && (
                <p className="flex flex-wrap gap-x-3 pl-7 text-xs text-muted-foreground tabular-nums">
                  {metrics.asr != null && <span>ASR {metrics.asr.toLocaleString(locale, { maximumFractionDigits: 2 })}%</span>}
                  {metrics.p95 != null && <span>p95 {metrics.p95.toLocaleString(locale, { maximumFractionDigits: 2 })} ms</span>}
                </p>
              )}
              {onOpenLogs && step?.outcome?.logRunId && <Button type="button" size="sm" variant="ghost" className="ml-7" onClick={() => onOpenLogs(step.outcome!.logRunId!)}>{messages.runLogs.openRun}</Button>}
              {error && <p className="pl-7 text-xs break-words text-destructive">{error}</p>}
              {state === 'failed' && result && <SuiteFailureDetails result={result} />}
              {result && <CallCheckResults checks={result.callChecks} stopped={state === 'stopped'} className="ml-7" />}
              {historyError && <p className="pl-7 text-xs break-words text-destructive">{messages.scenarioTest.historySaveError}: {historyError}</p>}
            </li>
          );
        })}
      </ol>
    </section>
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
        const unit = gate.metric === 'asr' || gate.metric === 'loss' ? '%' : gate.metric === 'mos' ? '' : ' ms';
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
