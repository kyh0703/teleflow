import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SipTimeline } from '@/features/execution/components/execution-timeline';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { logApi, type Call, type CallComparison, type Run } from '../api';
import { useRunEvents } from '../hooks/use-run-logs';
import { compareRunLogs, useRunLogStore } from '../store/run-log-store';
import { StoredRawMessage } from './stored-raw-message';
import { toActionLog } from './stored-sip';

export function RunLogCompareAction({ run }: { run: Run }) {
  const { messages, locale } = useI18n();
  const copy = messages.runLogs;
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState<Run[]>([]);
  const [base, setBase] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true); setError('');
    void (async () => {
      try {
        const candidates: Run[] = [];
        let before = 0;
        do {
          const page = await logApi.listRuns({ scenarioId: run.scenarioId, ...(before ? { before } : {}) });
          if (!active) return;
          candidates.push(...page.runs.filter((item) => item.id !== run.id));
          before = page.next || 0;
        } while (before);
        candidates.sort((a, b) => b.startedAt - a.startedAt);
        setRuns(candidates);
        setBase(candidates.find((item) => item.outcome !== 'running' && item.startedAt < run.startedAt)?.id ?? '');
      } catch (cause) { if (active) setError(String(cause)); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [open, run.id, run.scenarioId, run.startedAt]);
  return <>
    <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{copy.compare}</Button>
    {open && <div className="grid w-full gap-2 text-xs">
      {loading && <p role="status">{copy.loading}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!loading && !error && !runs.length && <p className="text-muted-foreground">{copy.noComparisonRuns}</p>}
      {!!runs.length && <><label className="grid gap-1">{copy.baseRun}<select className="h-8 min-w-0 rounded-md border border-input bg-background px-2" value={base} onChange={(event) => setBase(event.target.value)}>
        <option value="">{copy.selectRun}</option>
        {runs.map((item) => <option key={item.id} value={item.id}>{item.scenarioName || item.id} · {new Date(item.startedAt).toLocaleString(locale)} · {copy[item.outcome as 'completed'] ?? item.outcome}</option>)}
      </select></label><Button size="sm" variant="outline" disabled={!base || loading} onClick={() => { void compareRunLogs({ baseRunId: base, otherRunId: run.id }); setOpen(false); }}>{copy.compareLadders}</Button></>}
    </div>}
  </>;
}

export function RunLogComparison() {
  const comparison = useRunLogStore((state) => state.comparison);
  if (!comparison) return null;
  return <ComparisonDialog />;
}

function ComparisonDialog() {
  const comparison = useRunLogStore((state) => state.comparison)!;
  const { messages, locale } = useI18n();
  const copy = messages.runLogs;
  const [changedOnly, setChangedOnly] = useState(true);
  const [result, setResult] = useState<CallComparison | null>(null);
  const [runs, setRuns] = useState<[Run, Run] | null>(null);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const { baseRunId, otherRunId } = comparison;
  useEffect(() => {
    if (!baseRunId || !otherRunId) return;
    let active = true;
    setLoading(true); setError(''); setResult(null);
    void Promise.all([logApi.getRun(baseRunId), logApi.getRun(otherRunId), logApi.compareCalls(baseRunId, otherRunId, { changedOnly })])
      .then(([base, other, value]) => {
        if (!active) return;
        setRuns([base, other]); setResult(value);
        setSelected((current) => value.pairs.some((pair) => pair.key === current) ? current : (value.pairs.find((pair) => pair.changed) ?? value.pairs[0])?.key ?? '');
      }).catch((cause) => { if (active) setError(String(cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [baseRunId, otherRunId, changedOnly, retry]);
  const pair = result?.pairs.find((item) => item.key === selected);
  const problem = comparison.error === 'notFound' ? copy.notFound : comparison.error || error;
  return <Dialog open onOpenChange={(open) => { if (!open) useRunLogStore.setState({ comparison: null }); }}>
    <DialogContent className="flex h-[90vh] w-[96vw] max-w-none flex-col gap-3 overflow-hidden p-4">
      <DialogTitle className="pr-8">{copy.compareLadders}</DialogTitle>
      <DialogDescription className="sr-only">{copy.baseRun} · {copy.otherRun}</DialogDescription>
      {runs && <div className="grid gap-2 text-xs sm:grid-cols-2">{runs.map((run, index) => <p key={index} className="min-w-0 break-words"><span className="font-semibold">{index ? copy.otherRun : copy.baseRun}: </span>{run.scenarioName || run.id} · {new Date(run.startedAt).toLocaleString(locale)}</p>)}</div>}
      <div className="flex flex-wrap items-center gap-4 text-xs">
        {result && <p className="font-semibold tabular-nums">{copy.comparisonCount.replace('{changed}', String(result.changed)).replace('{total}', String(result.total))}</p>}
        <label className="flex items-center gap-2"><input type="checkbox" checked={changedOnly} onChange={(event) => setChangedOnly(event.target.checked)} />{copy.changedOnly}</label>
        {result?.truncated && <p role="status" className="text-amber-700 dark:text-amber-300">{copy.comparisonTruncated}</p>}
      </div>
      {(loading || comparison.loading) && <p role="status" className="text-xs text-muted-foreground">{copy.loading}</p>}
      {problem && <div role="alert" className="text-xs text-destructive">{problem}<Button size="sm" variant="ghost" onClick={() => setRetry((value) => value + 1)}>{copy.retry}</Button></div>}
      {result && !result.pairs.length && <p className="text-xs text-muted-foreground">{copy.emptyComparison}</p>}
      {pair?.stepsTruncated && <p role="status" className="text-xs text-amber-700 dark:text-amber-300">{copy.stepsTruncated}</p>}
      {result && !!result.pairs.length && <div className="flex min-h-0 flex-1 gap-3 overflow-auto">
        <ul className="w-52 shrink-0 overflow-auto border-r border-border pr-3">{result.pairs.map((item) => <li key={item.key}><button aria-pressed={selected === item.key} className={cn('grid w-full gap-1 rounded-md p-2 text-left text-xs hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring', selected === item.key && 'bg-primary/10')} onClick={() => setSelected(item.key)}>
          <span className="break-all font-mono">{item.key}</span><span>{copy[item.base?.result as 'passed'] ?? item.base?.result ?? '—'} → {copy[item.other?.result as 'passed'] ?? item.other?.result ?? '—'}</span>
          {item.changed && <span className="w-fit rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">{copy.changed}</span>}
        </button></li>)}</ul>
        {pair && runs && <div className="grid min-w-[44rem] flex-1 grid-cols-2 gap-3">{runs.map((run, index) => <ComparisonSide key={`${pair.key}:${run.id}`} run={run} call={index ? pair.other : pair.base} steps={index ? pair.otherSteps : pair.baseSteps} otherSteps={index ? pair.baseSteps : pair.otherSteps} firstDifference={pair.firstDifference} label={index ? copy.otherRun : copy.baseRun} />)}</div>}
      </div>}
    </DialogContent>
  </Dialog>;
}

function ComparisonSide({ run, call, steps, otherSteps, firstDifference, label }: { run: Run; call?: Call | null; steps: string[]; otherSteps: string[]; firstDifference: number; label: string }) {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const data = useRunEvents(run, { sipCallId: call?.sipCallId }, !!call);
  const trace = useMemo(() => data.events.filter((event) => event.sipMessage).map(toActionLog), [data.events]);
  return <section aria-label={label} className="flex min-h-0 min-w-0 flex-col gap-2 overflow-auto">
    <h3 className="text-xs font-semibold">{label}</h3>
    {!call ? <p className="p-4 text-xs text-muted-foreground">{copy.missingCall}</p> : <>
      <p className="break-all font-mono text-xs">{call.sipCallId}</p>
      {data.error && <div role="alert" className="text-xs text-destructive">{data.error}<Button size="sm" variant="ghost" onClick={data.retry}>{copy.retry}</Button></div>}
      {data.loading && <p role="status" className="text-xs text-muted-foreground">{copy.loading}</p>}
      <ol className="shrink-0 border-y border-border py-2 text-xs font-mono">{steps.map((step, index) => {
        const different = firstDifference >= 0 && index >= firstDifference && (index === firstDifference || step !== otherSteps[index]);
        return <li key={index} data-different={different || undefined} className={cn('px-2 py-1', different && 'bg-amber-500/15 font-semibold text-amber-800 dark:text-amber-200')}>{step}</li>;
      })}</ol>
      <div className="flex min-h-80 flex-1 flex-col"><SipTimeline key={`${run.id}:${call.sipCallId}:${data.events[0]?.sequence ?? 0}`} callMessages={[]} sipMessages={trace} query={call.sipCallId} compact emptyMessage={copy.emptySip} noMatchingCalls={copy.emptySip} renderRawMessage={(row) => row ? <StoredRawMessage key={row.id} runId={run.id} row={row} events={data.events} /> : null} /></div>
      {(data.hasPrevious || !!data.next) && <div className="flex gap-2"><Button size="sm" variant="outline" disabled={!data.hasPrevious || data.loading} onClick={data.loadPrevious}>{copy.previous}</Button><Button size="sm" variant="outline" disabled={!data.next || data.loading} onClick={data.loadMore}>{copy.moreEvents}</Button></div>}
    </>}
  </section>;
}
