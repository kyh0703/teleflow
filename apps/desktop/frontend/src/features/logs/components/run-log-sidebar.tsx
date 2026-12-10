import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Download, Pin, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { SipTimeline } from '@/features/execution/components/execution-timeline';
import type { ActionLog, SIPMessageDetail } from '@/features/execution/types/execution';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { logApi, type EventFilter, type LogEvent, type Run } from '../api';
import { useRunEvents, useRunLogs } from '../hooks/use-run-logs';
import { StoredRawMessage } from './stored-raw-message';
import { useRunLogStore } from '../store/run-log-store';
import { RunLogCalls } from './run-log-calls';

const control = 'h-8 min-w-0 rounded-md border border-input bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const outcomes = ['running', 'completed', 'failed', 'stopped'] as const;
const tones: Record<string, string> = {
  running: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  completed: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  failed: 'bg-destructive/10 text-destructive', stopped: 'bg-muted text-muted-foreground',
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
  return <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
    <span className="rounded bg-muted px-1.5 py-0.5">{kind}</span>
    <span className={cn('rounded px-1.5 py-0.5 font-medium', tones[run.outcome])}>{outcome}</span>
    <time dateTime={new Date(run.startedAt).toISOString()}>{new Date(run.startedAt).toLocaleString(locale)}</time>
    <span title={copy.duration}>{duration(run)}</span>
    <span>{copy.events.replace('{count}', String(run.eventCount))}</span>
    {dropped > 0 && <span className="font-medium text-amber-700 dark:text-amber-300">{copy.dropped.replace('{count}', String(dropped))}</span>}
  </div>;
}

export function RunLogSidebar({ scenarioId }: { scenarioId?: string | null }) {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const [outcome, setOutcome] = useState('');
  const [currentOnly, setCurrentOnly] = useState(false);
  const data = useRunLogs({ ...(outcome ? { outcome } : {}), ...(currentOnly && scenarioId ? { scenarioId } : {}) });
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
        await select(run, false);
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

  return <section aria-label={copy.title} className="flex h-full min-h-0 min-w-0 flex-col bg-card text-foreground">
    {(data.error || actionError) && <div role="alert" className="shrink-0 border-b border-border p-3 text-xs text-destructive">{errorText(data.error || actionError, copy.storageUnavailable)}<Button size="sm" variant="ghost" onClick={() => { setActionError(''); void data.load(); }}>{copy.retry}</Button></div>}
    {data.selected ? <>
      <div className="shrink-0 space-y-2 border-b border-border p-3">
        <div className="flex items-center gap-1">
          <Button size="icon-sm" variant="ghost" aria-label={copy.back} onClick={data.clearSelection}><ArrowLeft className="size-4" /></Button>
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold" title={data.selected.scenarioName}>{data.selected.scenarioName || data.selected.id}</h2>
          <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={data.selected.pinned ? copy.unpinSelected : copy.pinSelected} aria-pressed={data.selected.pinned} onClick={() => void pin(data.selected!)}><Pin className={cn('size-4', data.selected.pinned && 'fill-current')} /></Button>
          <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={copy.export} title={copy.export} onClick={() => void exportRun(data.selected!)}><Download className="size-4" /></Button>
          <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={copy.delete} title={copy.delete} onClick={() => void deleteRun(data.selected!)}><Trash2 className="size-4" /></Button>
        </div>
        <RunMetadata run={data.selected} />
        {data.selected.error && <p className="break-words text-xs text-destructive">{data.selected.error}</p>}
      </div>
      <RunLogDetail key={`${data.selected.id}:${navigation.version}`} run={data.selected} initialSipCallId={navigation.sipCallId} />
    </> : <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border p-3">
        <h2 className="w-full text-xs font-semibold">{copy.runs}</h2>
        <select className={control} aria-label={copy.outcome} value={outcome} onChange={(event) => setOutcome(event.target.value)}>
          <option value="">{copy.all}</option>{outcomes.map((value) => <option key={value} value={value}>{copy[value]}</option>)}
        </select>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={currentOnly} disabled={!scenarioId} onChange={(event) => setCurrentOnly(event.target.checked)} />{copy.currentScenario}</label>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {data.loading && <p role="status" className="p-4 text-xs text-muted-foreground">{copy.loading}</p>}
        {!data.loading && !data.error && !data.runs.length && <p className="p-6 text-center text-sm text-muted-foreground">{copy.emptyRuns}</p>}
        {data.runs.map((run) => <div key={run.id} className="flex items-start border-b border-border/70 hover:bg-muted/40">
          <button className="min-w-0 flex-1 space-y-2 p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" onClick={() => { setNavigation((current) => ({ version: current.version + 1 })); void data.select(run); }}>
            <span className="block truncate text-sm font-medium">{run.scenarioName || run.id}</span><RunMetadata run={run} />
          </button>
          <Button className="mr-2 mt-2" size="icon-sm" variant="ghost" disabled={busy} aria-label={`${run.pinned ? copy.unpin : copy.pin} ${run.id}`} aria-pressed={run.pinned} onClick={() => void pin(run)}><Pin className={cn('size-3.5', run.pinned && 'fill-current')} /></Button>
        </div>)}
        {!!data.next && <div className="p-3"><Button className="w-full" size="sm" variant="outline" disabled={data.loading} onClick={() => void data.load(data.next)}>{copy.moreRuns}</Button></div>}
      </div>
    </>}
  </section>;
}

function toActionLog(event: LogEvent): ActionLog {
  return {
    id: String(event.sequence), sequence: event.sequence, timestamp: event.timestamp,
    nodeId: event.nodeId, instanceId: event.instanceId, instanceLabel: event.instanceLabel,
    callId: event.callId, message: event.message,
    level: event.level === 'error' ? 'error' : event.level === 'warning' || event.level === 'warn' ? 'warning' : 'info',
    source: 'sip', sipMessage: event.sipMessage as unknown as SIPMessageDetail,
  };
}

function RunLogDetail({ run, initialSipCallId }: { run: Run; initialSipCallId?: string }) {
  const { messages, locale } = useI18n();
  const copy = messages.runLogs;
  const [tab, setTab] = useState<'calls' | 'logs' | 'sip'>(initialSipCallId ? 'sip' : 'calls');
  const [level, setLevel] = useState('');
  const [source, setSource] = useState('');
  const [instance, setInstance] = useState('');
  const [callId, setCallId] = useState('');
  const [text, setText] = useState('');
  const [sipCallId, setSipCallId] = useState(initialSipCallId ?? '');
  const filter: EventFilter = tab === 'sip' ? { ...(sipCallId ? { sipCallId } : {}) } : {
    ...(level ? { levels: [level] } : {}), ...(source ? { sources: [source] } : {}),
    ...(instance ? { instanceIds: [instance] } : {}), ...(callId ? { sipCallId: callId } : {}), ...(text ? { text } : {}),
  };
  const data = useRunEvents(run, filter, tab !== 'calls');
  const trace = useMemo(() => data.events.filter((event) => event.sipMessage).map(toActionLog), [data.events]);

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <div role="tablist" aria-label={copy.title} className="flex shrink-0 gap-1 border-b border-border px-3 py-2">
      {(['calls', 'logs', 'sip'] as const).map((value) => <button key={value} id={`run-log-tab-${value}`} role="tab" aria-selected={tab === value} aria-controls="run-log-content" tabIndex={tab === value ? 0 : -1} className={cn('rounded-md px-3 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', tab === value ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted')} onClick={() => setTab(value)} onKeyDown={(event) => {
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const tabs = ['calls', 'logs', 'sip'] as const;
          const next = tabs[event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (tabs.indexOf(value) + (event.key === 'ArrowRight' ? 1 : 2)) % 3];
          setTab(next);
          document.getElementById(`run-log-tab-${next}`)?.focus();
        }
      }}>{copy[value]}</button>)}
    </div>
    <div id="run-log-content" role="tabpanel" aria-labelledby={`run-log-tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
      {tab === 'calls' ? <RunLogCalls run={run} onShowCall={(id) => { setSipCallId(id); setTab('sip'); }} /> : <>
      {tab === 'logs' ? <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-border p-3">
        <select className={control} aria-label={copy.level} value={level} onChange={(event) => setLevel(event.target.value)}><option value="">{copy.level}: {copy.all}</option>{['debug', 'info', 'warning', 'error'].map((value) => <option key={value}>{value}</option>)}</select>
        <select className={control} aria-label={copy.source} value={source} onChange={(event) => setSource(event.target.value)}><option value="">{copy.source}: {copy.all}</option>{['action', 'engine', 'backend', 'library', 'sip'].map((value) => <option key={value}>{value}</option>)}</select>
        <input className={control} aria-label={copy.instance} placeholder={copy.instance} value={instance} onChange={(event) => setInstance(event.target.value)} />
        <input className={control} aria-label={copy.callId} placeholder={copy.callId} value={callId} onChange={(event) => setCallId(event.target.value)} />
        <input className={cn(control, 'col-span-2')} type="search" aria-label={copy.search} placeholder={copy.search} value={text} onChange={(event) => setText(event.target.value)} />
      </div> : <div className="shrink-0 border-b border-border p-3"><input className={cn(control, 'w-full')} aria-label={copy.sipCallId} placeholder={copy.sipCallId} value={sipCallId} onChange={(event) => setSipCallId(event.target.value)} /></div>}
      {data.error && <div role="alert" className="p-3 text-xs text-destructive">{errorText(data.error, copy.storageUnavailable)}<Button size="sm" variant="ghost" onClick={data.retry}>{copy.retry}</Button></div>}
      {data.loading && <p role="status" className="p-3 text-xs text-muted-foreground">{copy.loading}</p>}
      {tab === 'logs' ? <div className="min-h-0 flex-1 overflow-auto">
        {!data.loading && !data.error && !data.events.length && <p className="p-6 text-center text-xs text-muted-foreground">{copy.emptyEvents}</p>}
        {!!data.events.length && <table className="w-full border-collapse text-left text-[11px]">
          <thead className="sticky top-0 z-10 bg-muted text-muted-foreground"><tr>{[copy.time, copy.level, copy.source, copy.instance, copy.callId, copy.message].map((heading) => <th key={heading} className="whitespace-nowrap px-2 py-2 font-medium">{heading}</th>)}</tr></thead>
          <tbody>{data.events.map((event) => {
            const sipId = String(event.sipMessage?.callId || event.callId || '');
            return <tr key={event.sequence} className="border-b border-border/60 align-top hover:bg-muted/30">
              <td className="whitespace-nowrap px-2 py-2 font-mono text-muted-foreground">{new Date(event.timestamp).toLocaleTimeString(locale, { hour12: false })}.{String(event.timestamp % 1000).padStart(3, '0')}</td>
              <td className={cn('px-2 py-2', event.level === 'error' ? 'text-destructive' : 'text-muted-foreground')}>{event.level}</td><td className="px-2 py-2">{event.source}</td>
              <td className="px-2 py-2" title={event.instanceId}>{event.instanceLabel || event.instanceId || '—'}</td>
              <td className="px-2 py-2">{sipId ? <button className="max-w-28 truncate text-primary underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring" title={sipId} onClick={() => { setSipCallId(sipId); setTab('sip'); }}>{sipId}</button> : '—'}</td>
              <td className="min-w-48 whitespace-pre-wrap break-words px-2 py-2 font-mono">{event.message}</td>
            </tr>;
          })}</tbody>
        </table>}
      </div> : <SipTimeline key={`${run.id}:${sipCallId}:${data.events[0]?.sequence ?? 0}`} callMessages={[]} sipMessages={trace} query={sipCallId} compact emptyMessage={copy.emptySip} noMatchingCalls={copy.emptySip} renderRawMessage={(row) => row ? <StoredRawMessage key={row.id} runId={run.id} row={row} events={data.events} /> : null} />}
      {(data.hasPrevious || !!data.next) && <div className="flex shrink-0 justify-between gap-2 border-t border-border p-2">
        <Button size="sm" variant="outline" disabled={!data.hasPrevious || data.loading} onClick={data.loadPrevious}>{copy.previous}</Button>
        <Button size="sm" variant="outline" disabled={!data.next || data.loading} onClick={data.loadMore}>{copy.moreEvents}</Button>
      </div>}
      </>}
    </div>
  </div>;
}
