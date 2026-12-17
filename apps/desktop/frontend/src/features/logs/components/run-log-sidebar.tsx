import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowLeft, ArrowLeftRight, CircleX, Download, ListTree, PhoneCall, Pin, Search, Server, Trash2, X } from 'lucide-react';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { emptyFilters, LogFilterBar, SavedEvents } from './run-log-events';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Checkbox } from '@/components/ui/checkbox';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { SipTimeline } from '@/features/execution/components/execution-timeline';
import { RecordingShelf, type RecordingArchive } from '@/features/execution/components/recording-shelf';
import { focusSipSearch } from '@/features/execution/components/raw-sip-message-panel';
import { failureFindings, type TestVerdict } from '@/features/execution/components/failure-findings';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { logApi, type EventFilter, type Run, type RunDetail } from '../api';
import { useRunEvents, useRunLogs } from '../hooks/use-run-logs';
import { useRunLogStore } from '../store/run-log-store';
import { IncidentExport } from './incident-export';
import { RunLogCalls, type CallView } from './run-log-calls';
import { RunLogMetrics } from './run-log-metrics';
import { RunLogSearch } from './run-log-search';
import { RunLogCompareAction, RunLogComparison } from './run-log-comparison';
import { storedTrace, useStoredRawMessage } from './stored-sip';

const control = 'h-8 bg-card px-2 text-xs text-foreground shadow-none md:text-xs';
const outcomes = ['running', 'completed', 'failed', 'stopped'] as const;
const tones: Record<string, string> = {
  running: 'bg-accent text-[var(--accent-text)]',
  completed: 'bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]',
  failed: 'bg-[var(--flow-failure-bg)] text-destructive',
  stopped: 'bg-muted text-muted-foreground',
};

function duration(run: Run) {
  return `${(Math.max(0, (run.finishedAt || Date.now()) - run.startedAt) / 1000).toFixed(1)}s`;
}

function errorText(error: string, unavailable: string) {
  return error.includes('run log storage unavailable') ? unavailable : error;
}

function RunMetadata({ run }: { run: Run }) {
  const { messages, locale } = useI18n();
  const copy = messages.runLogs;
  const kind = ({ run: copy.run, test: copy.test, suite: copy.suite, cli: copy.cli })[run.kind] || run.kind;
  const outcome = ({ running: copy.running, completed: copy.completed, failed: copy.failed, stopped: copy.stopped })[run.outcome] || run.outcome;
  const dropped = run.dropped + (run.droppedProtected ?? 0);
  const started = new Date(run.startedAt);
  return <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground tabular-nums @min-[52rem]/logs:grid @min-[52rem]/logs:grid-cols-[6rem_5rem_12rem_5rem_7rem_auto] @min-[52rem]/logs:justify-items-start @min-[52rem]/logs:text-xs">
    <span className={cn('rounded-md px-1.5 py-0.5 font-semibold', tones[run.outcome])}>{outcome}</span>
    <span className="font-medium">{kind}</span>
    <time dateTime={started.toISOString()}>{started.toLocaleString(locale)}</time>
    <span title={copy.duration}>{duration(run)}</span>
    <span>{copy.events.replace('{count}', String(run.eventCount))}</span>
    {dropped > 0 && <span className="font-medium text-[var(--flow-event-ink)]">{copy.dropped.replace('{count}', String(dropped))}</span>}
  </span>;
}

export function RunLogSidebar({ scenarioId }: { scenarioId?: string | null }) {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const [outcome, setOutcome] = useState('');
  const [currentOnly, setCurrentOnly] = useState(false);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const scope = currentOnly && scenarioId ? scenarioId : undefined;
  const filtered = outcome || pinnedOnly || scope;
  const data = useRunLogs({
    ...(outcome ? { outcome } : {}),
    ...(scope ? { scenarioId: scope } : {}),
    ...(pinnedOnly ? { pinnedOnly } : {}),
  });
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRunLogStore((state) => state.request);
  const [navigation, setNavigation] = useState<{ sipCallId?: string; version: number }>({ version: 0 });
  const { clearSelection, select } = data;

  useEffect(() => {
    if (!request) return;
    let active = true;
    clearSelection();
    setActionError('');
    void (async () => {
      try {
        const run = request.runId ? await logApi.getRun(request.runId) : request.testRunId ? await logApi.findRunByTestRun(request.testRunId) : null;
        if (!active) return;
        if (!run) { setActionError(copy.notFound); return; }
        setNavigation((current) => ({ sipCallId: request.sipCallId, version: current.version + 1 }));
        await select(run, !request.runId);
      } catch (cause) {
        if (active) setActionError(/not found/i.test(String(cause)) ? copy.notFound : errorText(String(cause), copy.storageUnavailable));
      }
      finally { if (active) useRunLogStore.setState({ request: null }); }
    })();
    return () => { active = false; };
  }, [request, clearSelection, select, copy.notFound, copy.storageUnavailable]);

  async function pin(run: Run) {
    setActionError('');
    setBusy(true);
    try {
      await logApi.setPinned(run.id, !run.pinned);
      data.update({ ...run, pinned: !run.pinned });
      if (pinnedOnly && run.pinned) await data.load();
    } catch (cause) { setActionError(String(cause)); }
    finally { setBusy(false); }
  }
  async function exportRun(run: Run) {
    setActionError('');
    setBusy(true);
    try {
      const path = await logApi.exportRun(run.id);
      if (path) toast.success(copy.exported.replace('{path}', path));
    } catch (cause) { setActionError(String(cause)); }
    finally { setBusy(false); }
  }
  async function deleteRun(run: Run) {
    if (!await showConfirmModal(copy.deleteConfirm)) return;
    setActionError('');
    setBusy(true);
    try {
      await logApi.deleteRun(run.id);
      data.clearSelection();
      await data.load();
    } catch (cause) { setActionError(String(cause)); }
    finally { setBusy(false); }
  }

  return <section aria-label={copy.title} className="@container/logs flex h-full min-h-0 min-w-0 flex-col text-foreground">
    {(data.error || actionError) && <div role="alert" className="max-h-32 shrink-0 overflow-auto border-b border-border p-3 text-xs wrap-anywhere text-destructive">{redactSip(errorText(data.error || actionError, copy.storageUnavailable))}<Button size="sm" variant="ghost" onClick={() => { setActionError(''); void data.load(); }}>{copy.retry}</Button></div>}
    {data.selected ? <>
      <div className="shrink-0 space-y-1.5 border-b border-border bg-card px-3 py-2">
        <div className="-mx-1.5 flex flex-wrap items-center gap-0.5">
          <Button size="icon-sm" variant="ghost" aria-label={copy.back} title={copy.back} onClick={data.clearSelection}><ArrowLeft /></Button>
          <h2 className="operator-section-title min-w-0 flex-1 truncate" title={data.selected.scenarioName || data.selected.id}>{data.selected.scenarioName || data.selected.id}</h2>
          <RunLogCompareAction key={data.selected.id} run={data.selected} />
          <Button size="icon-sm" variant="ghost" disabled={busy} title={data.selected.pinned ? copy.unpinSelected : copy.pinSelected} aria-label={data.selected.pinned ? copy.unpinSelected : copy.pinSelected} aria-pressed={data.selected.pinned} onClick={() => void pin(data.selected!)}><Pin className={cn('size-4', data.selected.pinned && 'fill-current text-[var(--accent-text)]')} /></Button>
          <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={copy.export} title={copy.export} onClick={() => void exportRun(data.selected!)}><Download className="size-4" /></Button>
          <Button size="icon-sm" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={busy} aria-label={copy.delete} title={copy.delete} onClick={() => void deleteRun(data.selected!)}><Trash2 /></Button>
        </div>
        <RunMetadata run={data.selected} />
        {data.selected.error && <p className="max-h-24 overflow-y-auto rounded-lg bg-destructive/5 p-2 text-xs leading-5 wrap-anywhere text-destructive">{redactSip(data.selected.error)}</p>}
      </div>
      <RunLogDetail key={`${data.selected.id}:${navigation.version}`} run={data.selected} initialSipCallId={navigation.sipCallId} />
    </> : <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-card/80 px-3 pt-2.5">
      <h2 className="operator-section-title">{copy.runs}</h2>
      {scenarioId && <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
        <Checkbox className="size-3.5 cursor-pointer" checked={currentOnly} onCheckedChange={setCurrentOnly} />{copy.currentScenario}
      </label>}
    </div>}
    <RunLogSearch active={!data.selected} scenarioId={scope}>
      {!data.selected && <>
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-muted/50 px-3 py-2">
        <SelectField className={cn(control, 'max-w-64 flex-1')} aria-label={copy.outcome} value={outcome} onValueChange={setOutcome}>
          <SelectOption value="">{copy.outcome}: {copy.all}</SelectOption>
          {outcomes.map(value => <SelectOption key={value} value={value}>{copy[value]}</SelectOption>)}
        </SelectField>
        <Button variant="outline" size="sm" aria-label={copy.failedOnly} title={copy.failedOnly} aria-pressed={outcome === 'failed'}
          className="gap-1 text-xs aria-pressed:border-destructive/30 aria-pressed:bg-[var(--flow-failure-bg)] aria-pressed:text-destructive"
          onClick={() => setOutcome(outcome === 'failed' ? '' : 'failed')}>
          <CircleX aria-hidden="true" className="size-3.5 text-destructive" />{copy.failed}
        </Button>
        <Button variant="outline" size="sm" aria-label={copy.pinnedOnly} title={copy.pinnedOnly} aria-pressed={pinnedOnly}
          className="gap-1 text-xs aria-pressed:border-primary/30 aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)]"
          onClick={() => setPinnedOnly(!pinnedOnly)}>
          <Pin aria-hidden="true" className="size-3.5" />{copy.pinned}
        </Button>
        {filtered && <Button size="icon-sm" variant="ghost" title={copy.resetFilters} aria-label={copy.resetFilters}
          onClick={() => { setOutcome(''); setPinnedOnly(false); setCurrentOnly(false); }}><X /></Button>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-card">
        {data.loading && <p role="status" className="p-4 text-xs text-muted-foreground">{copy.loading}</p>}
        {!data.loading && !data.error && !data.runs.length && (
          <p role="status" className="px-4 py-8 text-center text-xs text-muted-foreground">{filtered ? copy.filteredEmpty : copy.emptyRuns}</p>
        )}
        {data.runs.map(run => <div key={run.id} className={cn('flex items-start border-b border-l-2 border-b-border/70 hover:bg-muted/60', run.outcome === 'failed' ? 'border-l-destructive bg-destructive/[0.025]' : 'border-l-transparent')}>
          <Button type="button" variant="ghost" size="custom" className="grid min-w-0 flex-1 cursor-pointer grid-cols-1 justify-stretch gap-1.5 rounded-none px-3 py-2.5 text-left font-normal whitespace-normal focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @min-[52rem]/logs:grid-cols-[minmax(0,1fr)_minmax(39rem,55%)] @min-[52rem]/logs:py-3" onClick={() => { setNavigation(current => ({ version: current.version + 1 })); void data.select(run); }}>
            <span className="flex min-w-0 items-center gap-2 text-[13px] font-semibold">
              <span className="truncate" title={run.scenarioName || run.id}>{run.scenarioName || run.id}</span>
              {run.testRunId ? <span className="shrink-0 font-mono text-[11px] font-normal text-muted-foreground">#{run.testRunId}</span> : null}
            </span>
            <RunMetadata run={run} />
            {run.error && <span className="col-span-full line-clamp-2 text-xs leading-5 wrap-anywhere text-destructive">{redactSip(run.error)}</span>}
          </Button>
          <Button className="mr-1.5 self-center text-muted-foreground aria-pressed:text-[var(--accent-text)]" size="icon-sm" variant="ghost" disabled={busy} title={run.pinned ? copy.unpin : copy.pin} aria-label={`${run.pinned ? copy.unpin : copy.pin} ${run.id}`} aria-pressed={run.pinned} onClick={() => void pin(run)}><Pin className={cn('size-3.5', run.pinned && 'fill-current')} /></Button>
        </div>)}
        {!!data.next && <div className="p-3"><Button className="w-full" size="sm" variant="outline" disabled={data.loading} onClick={() => void data.load(data.next)}>{copy.moreRuns}</Button></div>}
      </div>
      </>}
    </RunLogSearch>
    <RunLogComparison />
  </section>;
}


const inspectorTabs = [
  { key: 'calls', icon: PhoneCall },
  { key: 'logs', icon: ListTree },
  { key: 'sip', icon: ArrowLeftRight },
  { key: 'register', icon: Server },
  { key: 'metrics', icon: Activity },
] as const;

type InspectorTab = (typeof inspectorTabs)[number]['key'];

function FailureSummary({ verdict, showCall }: { verdict: TestVerdict; showCall: (id: string) => void }) {
  const { messages } = useI18n();
  const copy = messages.failureDiagnosis;
  const findings = useMemo(() => failureFindings(verdict, messages), [verdict, messages]);
  if (!findings.length) return null;
  return (
    <section aria-label={copy.title} className="max-h-40 shrink-0 overflow-y-auto border-b border-destructive/15 bg-destructive/5 text-xs">
      {findings.map(({ expected, observed, advice, callId, instance }, index) => (
        <div key={index} className="flex items-start gap-2 border-b border-destructive/10 px-3 py-2 last:border-0">
          <Disclosure className="min-w-0 flex-1 leading-5 wrap-anywhere" triggerClassName="text-xs leading-5 font-semibold text-destructive" title={
            <span className="min-w-0">
              {copy.title}
              {instance && <span className="ml-2 font-normal text-muted-foreground">{instance}</span>}
              <span className="flex flex-wrap gap-x-3 font-normal text-foreground">
                {expected && <span>{copy.expected} <code>{expected}</code></span>}
                <span>{copy.observed} <code className="font-semibold">{observed}</code></span>
              </span>
            </span>
          }>
            <p className="mt-1">{copy.advice[advice].cause}</p>
            <p className="text-muted-foreground">{copy.advice[advice].next}</p>
          </Disclosure>
          {callId && <Button size="xs" variant="outline" onClick={() => showCall(callId)}><ArrowLeftRight aria-hidden="true" />{messages.scenarioTest.sipTrace}</Button>}
        </div>
      ))}
    </section>
  );
}

function RunLogDetail({ run, initialSipCallId }: { run: RunDetail; initialSipCallId?: string }) {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const [tab, setTab] = useState<InspectorTab>(initialSipCallId ? 'sip' : 'calls');
  const [callsVisited, setCallsVisited] = useState(!initialSipCallId);
  const [filters, setFilters] = useState(emptyFilters);
  const { level, source, instance, callId, text } = filters;
  const [sipCallId, setSipCallId] = useState(initialSipCallId ?? '');
  const [view, setView] = useState<CallView>();
  const [listen, setListen] = useState<{ id: string; seconds: number }>();
  const [removed, setRemoved] = useState<string[]>([]);
  const recordings = useMemo(() => removed.length ? run.recordings?.filter(item => !removed.includes(item.id)) : run.recordings, [run.recordings, removed]);
  const [recordingId, setRecordingId] = useState('');
  async function deleteRecording(id: string) {
    if (!await showConfirmModal(copy.deleteRecordingConfirm)) return;
    try {
      await logApi.deleteRecording(run.id, id);
      setRemoved(current => [...current, id]);
    } catch (cause) {
      toast.error(String(cause));
    }
  }
  function selectRecording(id: string) {
    setListen(undefined);
    setRecordingId(id);
  }
  const archive = recordings?.length ? { archiveRunId: run.id, recordings, recordingId, onSelect: selectRecording, onDelete: deleteRecording } : undefined;
  const filter: EventFilter = tab === 'sip' ? { sipOnly: true, includeAudio: true, excludeSipMethods: ['REGISTER'], ...(sipCallId ? { sipCallId } : {}) }
    : tab === 'register' ? { sipOnly: true, sipMethods: ['REGISTER'] } : {
    ...(level ? { levels: level === 'issues' ? ['error', 'warning', 'warn'] : level === 'warning' ? ['warning', 'warn'] : [level] } : {}),
    ...(source ? { sources: [source] } : {}),
    ...(instance ? { instanceIds: [instance] } : {}), ...(callId ? { sipCallId: callId } : {}), ...(text ? { text } : {}),
  };
  function showCall(id: string, target?: CallView) {
    setView(target);
    setSipCallId(id);
    selectTab('sip');
    document.getElementById('run-log-tab-sip')?.focus();
  }
  function selectTab(value: InspectorTab) {
    if (value === 'calls') setCallsVisited(true);
    if (value !== 'calls') setListen(undefined);
    if (value !== 'sip') setView(undefined);
    setTab(value);
  }
  function filterSip(id: string) {
    setView(undefined);
    setSipCallId(id);
  }

  return <Tabs value={tab} onValueChange={value => {
    const item = inspectorTabs.find(entry => entry.key === value);
    if (item) selectTab(item.key);
  }} className="min-w-0 flex-1 bg-card">
    {run.failure && (tab === 'logs' || tab === 'calls') && <FailureSummary verdict={run.failure} showCall={showCall} />}
    <div className="operator-bar flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1">
      <TabsList activateOnFocus aria-label={copy.title} className="grid min-w-0 flex-1 basis-64 grid-cols-5 gap-0.5 rounded-none bg-transparent p-0">
        {inspectorTabs.map(({ key, icon: Icon }) => (
          <TabsTrigger key={key} value={key}
            className="h-8 gap-1.5 rounded-md px-1 text-xs hover:bg-muted/50 focus-visible:-outline-offset-2 aria-selected:bg-accent aria-selected:font-semibold aria-selected:shadow-none">
            <Icon aria-hidden="true" className="size-3.5 shrink-0 @max-[23rem]/logs:hidden" />{copy[key]}
          </TabsTrigger>
        ))}
      </TabsList>
      {run.outcome !== 'running' && <IncidentExport runId={run.id} recordings={recordings} />}
    </div>
    <TabsContent value="calls" keepMounted={callsVisited} className="flex flex-1 flex-col hidden:hidden" onKeyDown={focusSipSearch}>
        <RunLogCalls run={run} onShowCall={showCall} archive={archive} onListen={id => {
          setRecordingId(id);
          setListen({ id, seconds: 0 });
        }} />
      {tab === 'calls' && archive && <RecordingShelf {...archive} cue={listen} onShowCall={showCall} />}
    </TabsContent>
    <TabsContent value="metrics" className="flex flex-1 flex-col"><RunLogMetrics run={run} /></TabsContent>
    <TabsContent value="logs" className="flex flex-1 flex-col" onKeyDown={focusSipSearch}>
      <LogFilterBar filters={filters} update={setFilters} />
      <RunEventPage run={run} filter={filter} view={view} archive={archive} showCall={showCall} />
    </TabsContent>
    <TabsContent value="register" className="flex flex-1 flex-col" onKeyDown={focusSipSearch}>
      <RunEventPage run={run} filter={filter} view={view} archive={archive} showCall={showCall} />
    </TabsContent>
    <TabsContent value="sip" className="flex flex-1 flex-col" onKeyDown={focusSipSearch}>
          <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-muted/40 px-3 py-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" aria-hidden="true" />
              <Input type="search" spellCheck={false} autoComplete="off" className={cn(control, 'pl-8 font-mono [&::-webkit-search-cancel-button]:hidden')} aria-label={copy.sipCallId} placeholder={copy.sipCallId} value={sipCallId} onChange={event => filterSip(event.target.value)} />
            </div>
            {sipCallId && <Button size="icon-sm" variant="ghost" aria-label={copy.resetFilters} title={copy.resetFilters} onClick={() => filterSip('')}><X /></Button>}
          </div>
      <RunEventPage run={run} filter={filter} view={view} archive={archive} showCall={showCall} />
    </TabsContent>
  </Tabs>;
}

function RunEventPage({ run, filter, view, archive, showCall }: {
  run: Run;
  filter: EventFilter;
  view?: CallView;
  archive?: RecordingArchive;
  showCall: (id: string) => void;
}) {
  const { messages: { runLogs: copy } } = useI18n();
  const data = useRunEvents(run, filter);
  const trace = useMemo(() => filter.sipOnly ? storedTrace(data.events) : undefined, [filter.sipOnly, data.events]);
  const loadRawMessage = useStoredRawMessage(run.id);
  return <>
    {data.error && <div role="alert" className="p-3 text-xs wrap-anywhere text-destructive">{redactSip(errorText(data.error, copy.storageUnavailable))}<Button size="sm" variant="ghost" onClick={data.retry}>{copy.retry}</Button></div>}
    {data.loading && <p role="status" className="p-3 text-xs text-muted-foreground">{copy.loading}</p>}
    {!data.loading && trace && (!data.error || data.events.length > 0) ? <SipTimeline key={`${filter.sipCallId}:${data.events[0]?.sequence ?? 0}`} callMessages={[]} {...trace} query={filter.sipCallId} compact
      logRunId={run.id} running={run.outcome === 'running'} initialQuality={view === 'rtp'} initialResponseCode={typeof view === 'object' ? view.responseCode : undefined}
      archive={archive} emptyMessage={copy.emptySip} noMatchingCalls={copy.emptySip} loadRawMessage={loadRawMessage} />
      : !filter.sipOnly && <div className="min-h-0 flex-1 overflow-auto">
        {!data.loading && !data.error && !data.events.length && <p role="status" className="p-6 text-center text-xs text-muted-foreground">{copy.emptyEvents}</p>}
        {!!data.events.length && <SavedEvents events={data.events} showCall={showCall} />}
      </div>}
    {(data.hasPrevious || !!data.next) && <div className="flex shrink-0 justify-between gap-2 border-t border-border p-2">
      <Button size="sm" variant="outline" disabled={!data.hasPrevious || data.loading} onClick={data.loadPrevious}>{copy.previous}</Button>
      <Button size="sm" variant="outline" disabled={!data.next || data.loading} onClick={data.loadMore}>{copy.moreEvents}</Button>
    </div>}
  </>;
}
