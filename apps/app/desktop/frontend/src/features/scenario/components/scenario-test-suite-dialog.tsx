import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Events } from '@wailsio/runtime';
import { Download, FlaskConical, ListChecks, Play, SlidersHorizontal, Square, TableProperties, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogSurface, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { CallCheckResults, ScenarioTestRuleHint } from '@/features/execution/components/scenario-test-rules';
import { gateUnit } from '@/features/execution/components/gate-unit';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { RunScenarioTestSuite, StopScenarioTestSuite } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { SaveScenarioCISuite } from '../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding';
import type { Item, Step } from '../../../../bindings/teleflow/internal/app/execution/testsuite/models';
import type { ScenarioListItem } from '../hooks/use-scenario-api';
import { SuiteRunComparison } from './suite-run-comparison';
import { loadSavedSuites, loadSuiteRuns, recordSuiteRun, storeSavedSuites, type SavedSuite, type Selection, type SuiteRunSnapshot } from './suite-storage';
import { openRunLog } from '@/features/logs/store/run-log-store';

type SavedScenario = Pick<ScenarioListItem, 'id' | 'name'>;

type SuiteRun = { scenarios: readonly SavedScenario[]; steps: readonly (Step | undefined)[] } & (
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

export function ScenarioTestSuiteDialog({ scenarios, builtInChecks, loading, engineRunning, persistFlowSession, verifyStoredEndpoints, onFinished }: {
  builtInChecks: ReadonlyMap<string, string> | null | undefined;
  scenarios: readonly SavedScenario[];
  loading: boolean;
  engineRunning: boolean;
  persistFlowSession: () => Promise<boolean>;
  verifyStoredEndpoints: (selection: readonly SavedScenario[]) => Promise<ReadonlyMap<string, string>>;
  onFinished?: () => void;
}) {
  const { messages } = useI18n();
  const copy = messages.scenarioTree.suite;
  const starterTrigger = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<Selection[]>([]);
  const [view, setView] = useState<'settings' | 'log'>('settings');
  const [run, setRun] = useState<SuiteRun | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportPath, setExportPath] = useState('');
  const [setupError, setSetupError] = useState('');
  const [savedSuites, setSavedSuites] = useState<SavedSuite[] | null>(null);
  const [suiteId, setSuiteId] = useState('');
  const [suiteName, setSuiteName] = useState('');
  const [saveStatus, setSaveStatus] = useState('');
  const [comparison, setComparison] = useState<SuiteRunSnapshot[] | null>(null);
  const pending = run !== null && 'id' in run;
  const busy = pending || exporting;
  const enabled = useMemo(() => selection.filter((item) => item.enabled), [selection]);
  const scenarioNames = useMemo(() => new Map(scenarios.map(({ id, name }) => [id, name])), [scenarios]);
  const starterSelection = useMemo(() => {
    const installed: Selection[] = [];
    if (builtInChecks) {
      for (const [id, expectations] of builtInChecks) {
        const name = scenarioNames.get(id);
        if (name !== undefined) installed.push({ id, name, enabled: true, expectations, gate: '', localOnly: true });
      }
    }
    return installed;
  }, [builtInChecks, scenarioNames]);
  const canUseStarterChecks = !loading && starterSelection.length > 0;
  const hasUnavailable = !loading && enabled.some(({ id }) => !scenarioNames.has(id));
  const missingChecks = enabled.some(({ autoExpectations, expectations, gate }) => !autoExpectations && !expectations.trim() && !gate.trim());
  const canSave = !busy && !loading && selection.length > 0 && !missingChecks && !hasUnavailable;
  const canRun = canSave && enabled.length > 0 && !engineRunning;
  const notice = hasUnavailable ? copy.removeUnavailable : missingChecks ? copy.missingChecks
    : selection.length && !enabled.length ? copy.noneEnabled : engineRunning ? copy.engineBusy : '';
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
    if (!next && busy) return;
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
      loadSuite('');
      setView('settings');
      setComparison(null);
    }
  }

  function blockDismissal(event: Event) {
    if (busy) event.preventDefault();
  }

  function loadSuite(id: string, preset?: Selection[]) {
    const suite = savedSuites?.find((entry) => entry.id === id);
    setSuiteId(suite?.id ?? '');
    setSuiteName(suite?.name ?? '');
    changeSelection(suite?.selection ?? preset ?? []);
    setRun(null);
  }

  function changeSelection(next: Selection[]) {
    setSelection(next);
    setSetupError('');
    setSaveStatus('');
    setExportPath('');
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
    if (selection.some(({ id }) => id === scenario.id)) {
      changeSelection(selection.filter(({ id }) => id !== scenario.id));
      return;
    }
    const preset = builtInChecks?.get(scenario.id);
    changeSelection([...selection, {
      id: scenario.id, name: scenario.name, enabled: true, autoExpectations: preset === undefined, expectations: preset ?? '', gate: '',
      ...(selection.some(({ localOnly }) => localOnly) ? { localOnly: true } : {}),
    }]);
  }

  function selectedScenarios() {
    return enabled.map(({ id, name }) => ({ id, name: scenarioNames.get(id) ?? name }));
  }

  async function prepareSuite(scenarios: readonly SavedScenario[]): Promise<Item[]> {
    if (!(await persistFlowSession())) throw new Error(copy.saveFailed);
    const defaults = await verifyStoredEndpoints(scenarios);
    return enabled.map(({ id, expectations, autoExpectations, gate, localOnly }) => ({
      scenarioId: id,
      expectations: (autoExpectations ? defaults.get(id)! : expectations).split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      gate: gate.trim(),
      ...(localOnly ? { localOnly: true } : {}),
    }));
  }

  async function exportSuite() {
    if (!canRun) return;
    setExporting(true);
    setExportPath('');
    setSetupError('');
    try {
      const items = await prepareSuite(selectedScenarios());
      setExportPath(await SaveScenarioCISuite(items));
    } catch (cause) {
      setSetupError(formatMessage(copy.exportFailed, { error: cause instanceof Error ? cause.message : String(cause) }));
    } finally {
      setExporting(false);
    }
  }

  async function runSuite() {
    if (!canRun) return;
    const id = crypto.getRandomValues(new Uint32Array(2)).join('-');
    const scenarios = selectedScenarios();
    const initialRun: SuiteRun = { id, phase: 'saving', scenarios, steps: [] };
    setRun(initialRun);
    setView('log');
    setSaveStatus('');
    setSetupError('');
    try {
      const items = await prepareSuite(scenarios);
      setRun({ ...initialRun, phase: 'running' });
      const summary = await RunScenarioTestSuite(id, items);
      setRun({ phase: summary.stopped ? 'stopped' : 'complete', scenarios, steps: summary.results });
      if (suiteId) {
        try {
          recordSuiteRun(suiteId, summary, items, scenarios);
        } catch {
          setSetupError(copy.storeComparisonFailed);
        }
      }
    } catch (cause) {
      setRun(run);
      setView('settings');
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
        <Button type="button" size="sm" variant="outline" className="border-primary/25 bg-primary/5 text-xs text-[var(--accent-text)] hover:bg-primary/10">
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
        <DialogSurface
          className="fixed top-1/2 left-1/2 z-50 flex h-[44rem] max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-lg"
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
          {comparison ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <SuiteRunComparison runs={comparison} name={savedSuites?.find(({ id }) => id === suiteId)?.name ?? suiteName} />
            </div>
          ) : (
            <Tabs className="flex-1" value={view} onValueChange={(value) => setView(value === 'log' ? 'log' : 'settings')}>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
                <TabsList aria-label={copy.title} activateOnFocus className="gap-0.5 rounded-lg p-0.5">
                  <TabsTrigger className="h-7 text-xs" value="settings"><SlidersHorizontal aria-hidden="true" className="size-3.5" />{copy.settings}</TabsTrigger>
                  <TabsTrigger className="h-7 text-xs" value="log"><TableProperties aria-hidden="true" className="size-3.5" />{copy.runLog}</TabsTrigger>
                </TabsList>
                <span aria-live="polite" className="text-xs font-medium text-muted-foreground tabular-nums">
                  {formatMessage(copy.enabledCount, { enabled: enabled.length, total: selection.length })}
                </span>
              </div>
              <TabsContent value="settings" className="flex-1 overflow-y-auto overscroll-contain">
                <fieldset disabled={busy} className="min-w-0 disabled:opacity-70">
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
                    <SelectField className="h-8 min-w-0 bg-background px-2 font-normal" aria-label={copy.savedSuites}
                      value={suiteId} disabled={!savedSuites || loading || busy} onValueChange={loadSuite}>
                      <SelectOption value="">{copy.newSuite}</SelectOption>
                      {savedSuites?.map((suite) => <SelectOption key={suite.id} value={suite.id}>{suite.name}</SelectOption>)}
                    </SelectField>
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
                <SuiteSetup scenarios={scenarios} scenarioNames={scenarioNames} loading={loading || builtInChecks === undefined}
                  selection={selection} enabledCount={enabled.length} onToggle={toggleScenario} onChange={changeSelection} />
                </fieldset>
              </TabsContent>
              <TabsContent value="log" className="flex-1 overflow-y-auto overscroll-contain">
                {run ? (
                  <SuiteResults selection={run.scenarios} steps={run.steps} onOpenLogs={busy ? undefined : (runId) => {
                    changeOpen(false);
                    openRunLog({ runId });
                  }} />
                ) : <p className="p-4 text-sm text-muted-foreground">{copy.emptyLog}</p>}
              </TabsContent>
            </Tabs>
          )}
          <footer className="shrink-0 space-y-2 border-t border-border px-4 py-3">
            {error && <p role="alert" className="text-xs wrap-anywhere text-destructive">{error}</p>}
            {!comparison && !busy && notice && <p className="text-xs text-muted-foreground">{notice}</p>}
            {!comparison && view === 'settings' && exportPath && (
              <div role="status" className="max-h-[30dvh] space-y-1 overflow-y-auto rounded-md bg-muted/50 p-2 text-xs wrap-anywhere select-text">
                <p className="font-medium">{formatMessage(copy.exportSaved, { path: exportPath })}</p>
                <p>{copy.exportCommand} <code className="select-all">teleflow run --suite suite.json --output-dir results</code></p>
                <p>{copy.exportOutput}</p>
                <p className="text-muted-foreground">{messages.scenarioTest.ciBundleHint}</p>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {exporting && <span role="status" className="text-sm font-medium">{copy.exporting}</span>}
              {!comparison && !exporting && run && (pending || view === 'log') && (
                <span role="status" className="text-sm font-medium">{copy.phase[run.phase]}</span>
              )}
              <div className="ml-auto flex flex-wrap gap-2">
                <DialogClose asChild>
                  <Button type="button" variant="outline" size="sm" disabled={busy}>{copy.close}</Button>
                </DialogClose>
                {comparison && <Button type="button" size="sm" onClick={() => setComparison(null)}>{copy.backFromComparison}</Button>}
                {!comparison && !busy && suiteId && (
                  <Button type="button" size="sm" variant="outline" onClick={openComparison}>{copy.compareRuns}</Button>
                )}
                {!comparison && !pending && view === 'settings' && (
                  <Button type="button" size="sm" variant="outline" disabled={!canRun} onClick={() => void exportSuite()}>
                    <Download aria-hidden="true" /> {copy.exportCI}
                  </Button>
                )}
                {!comparison && !pending && <Button type="button" size="sm" disabled={!canRun} onClick={() => void runSuite()}>
                  <Play aria-hidden="true" /> {view === 'log' && run ? copy.runAgain : copy.run}
                </Button>}
                {(run?.phase === 'running' || run?.phase === 'stopping') && (
                  <Button type="button" size="sm" variant="destructive" disabled={run.phase === 'stopping'} onClick={() => void stopSuite()}>
                    <Square aria-hidden="true" /> {copy.stop}
                  </Button>
                )}
              </div>
            </div>
          </footer>
        </DialogSurface>
      </DialogPortal>
    </Dialog>
  );
}

function SuiteSetup({ scenarios, scenarioNames, loading, selection, enabledCount, onToggle, onChange }: {
  scenarios: readonly SavedScenario[];
  scenarioNames: ReadonlyMap<string, string>;
  loading: boolean;
  selection: readonly Selection[];
  enabledCount: number;
  onToggle: (scenario: SavedScenario) => void;
  onChange: (next: Selection[]) => void;
}) {
  const { messages } = useI18n();
  const { suite: copy, emptyState, loading: loadingText } = messages.scenarioTree;
  const test = messages.scenarioTest;
  const hintId = useId();
  const selectedIds = new Set<string>();
  for (const { id } of selection) selectedIds.add(id);

  function update(member: Selection) {
    onChange(selection.map((item) => item.id === member.id ? member : item));
  }

  function setAll(enabled: boolean) {
    onChange(selection.map((item) => item.enabled === enabled ? item : { ...item, enabled }));
  }

  return (
    <div className="grid sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
      <section className="min-w-0 self-start p-4 sm:sticky sm:top-0">
        <h3 className="text-sm font-semibold">{copy.savedScenarios}</h3>
        {selection.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{copy.membershipHint}</p>}
        {loading || !scenarios.length ? (
          <p className="mt-2 text-xs text-muted-foreground">{loading ? loadingText : emptyState}</p>
        ) : (
          <ul role="list" aria-label={copy.savedScenarios} className="mt-2 max-h-[min(45dvh,24rem)] space-y-0.5 overflow-y-auto">
            {scenarios.map((scenario) => (
              <li key={scenario.id}>
                <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted has-aria-checked:bg-primary/8">
                  <Checkbox className="mt-0.5" checked={selectedIds.has(scenario.id)} onCheckedChange={() => onToggle(scenario)} />
                  <span className="min-w-0 break-words">{scenario.name}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="min-w-0 border-t border-border p-4 sm:border-t-0 sm:border-l">
        <div className="flex flex-wrap items-center gap-1">
          <h3 className="mr-auto text-sm font-semibold">{copy.runOrder}</h3>
          {selection.length > 0 && (
            <>
              <Button type="button" size="xs" variant="outline" disabled={enabledCount === selection.length} onClick={() => setAll(true)}>{copy.enableAll}</Button>
              <Button type="button" size="xs" variant="outline" disabled={!enabledCount} onClick={() => setAll(false)}>{copy.disableAll}</Button>
            </>
          )}
        </div>
        {selection.length ? (
          <Disclosure id={hintId} title={copy.ruleHelp} className="mt-2 text-xs text-muted-foreground"
            triggerClassName="font-medium hover:text-foreground">
            <ScenarioTestRuleHint id={`${hintId}-rules`} className="mt-2" />
          </Disclosure>
        ) : <p className="mt-1 text-xs text-muted-foreground">{copy.addHint}</p>}
        {selection.length > 0 && (
          <ol role="list" aria-label={copy.runOrder} className="mt-2 divide-y divide-border">
            {selection.map((scenario, index) => {
              const currentName = scenarioNames.get(scenario.id);
              const name = currentName ?? scenario.name;
              return (
                <li key={scenario.id} className={cn('grid gap-2 py-3', !scenario.enabled && 'text-muted-foreground')}>
                  <div className="flex items-center gap-2">
                    <OrderedScenarioName index={index} name={name} />
                    {scenario.localOnly && <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{copy.localOnly}</span>}
                    <Switch className="ml-auto" aria-label={formatMessage(copy.enableScenario, { name })} checked={scenario.enabled}
                      onCheckedChange={(enabled) => update({ ...scenario, enabled })} />
                    <Button type="button" size="icon-xs" variant="ghost" aria-label={formatMessage(copy.remove, { name })}
                      onClick={() => onToggle(scenario)}><X aria-hidden="true" /></Button>
                  </div>
                  {!loading && currentName === undefined && (
                    <p className={cn('text-xs', scenario.enabled && 'text-destructive')}>{copy.unavailableScenario}</p>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="grid min-w-0 content-start gap-1 text-xs font-medium">
                      {test.expectations}
                      <Textarea aria-label={`${test.expectations}: ${name}`} aria-details={hintId} rows={2} spellCheck={false} value={scenario.expectations}
                        className="field-sizing-fixed min-h-0 resize-y bg-background px-2 py-1 font-mono text-xs focus-visible:ring-2 focus-visible:ring-ring disabled:bg-muted/40 md:text-xs"
                        placeholder={scenario.autoExpectations ? copy.autoExpectations : undefined}
                        disabled={!scenario.enabled} onChange={(event) => update({ ...scenario, autoExpectations: false, expectations: event.target.value })} />
                    </label>
                    <label className="grid min-w-0 content-start gap-1 text-xs font-medium">
                      {test.gates}
                      <Input aria-label={`${test.gates}: ${name}`} className="h-8 bg-background px-2 font-mono text-xs md:text-xs" spellCheck={false}
                        placeholder="asr>=99,p95<=300" value={scenario.gate} disabled={!scenario.enabled}
                        onChange={(event) => update({ ...scenario, gate: event.target.value })} />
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
          const state = (step?.state ?? 'queued') as keyof typeof stepTones;
          const result = step?.outcome?.result;
          const metrics = result?.metrics;
          const error = step?.error || result?.error;
          const historyError = step?.outcome?.historyError;
          const logRunId = step?.outcome?.logRunId;
          return (
            <TableRow key={id} aria-live="polite" aria-atomic="true" className="text-xs [&>td]:align-top">
              <TableCell className="space-y-2 wrap-anywhere">
                <OrderedScenarioName index={index} name={name} />
                {error && <p className="pl-7 text-destructive">{error}</p>}
                {state === 'failed' && result && <SuiteFailureDetails result={result} />}
                {result && <CallCheckResults checks={result.callChecks} stopped={state === 'stopped'} className="ml-7" />}
                {historyError && <p className="pl-7 text-destructive">{messages.scenarioTest.historySaveError}: {historyError}</p>}
              </TableCell>
              <TableCell>
                <span className={cn('inline-block rounded-sm border border-border px-2 py-0.5 font-semibold', stepTones[state])}>{copy.states[state]}</span>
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
