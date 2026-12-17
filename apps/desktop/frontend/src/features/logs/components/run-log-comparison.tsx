import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { GitCompareArrows } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SelectField, SelectOption } from '@/components/ui/select';
import { SipTimeline } from '@/features/execution/components/execution-timeline';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { cn } from '@/lib/utils';
import { logApi, type Call, type Run } from '../api';
import { useRunEvents } from '../hooks/use-run-logs';
import { previousRunOptions } from '../previous-runs';
import { compareRunLogs, useRunLogStore } from '../store/run-log-store';
import { RunLogCallLink } from './run-log-call-link';
import { RunLogComparisonSummary } from './run-log-comparison-summary';
import { storedTrace, useStoredRawMessage } from './stored-sip';

export function RunLogCompareAction({ run }: { run: Run }) {
  const { locale, messages: { runLogs: copy } } = useI18n();
  const [open, setOpen] = useState(false);
  return <>
    <Button className="px-2 text-xs" size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <GitCompareArrows aria-hidden />{copy.compare}
    </Button>
    {open && <div className="order-last mx-1.5 my-1 grid w-full min-w-0 grid-cols-1 gap-2 rounded-lg bg-muted/60 p-2.5 text-xs">
      {run.outcome === 'running'
        ? <p role="status" className="text-muted-foreground">{locale === 'ko' ? '실행이 끝나면 이전 실행과 비교할 수 있습니다.' : 'Wait for this run to finish before comparing it.'}</p>
        : <BaselinePicker run={run} onClose={() => setOpen(false)} />}
    </div>}
  </>;
}

function ComparisonError({ error, retry }: { error: unknown; retry: () => void }) {
  const { messages: { runLogs: copy } } = useI18n();
  const text = String(error);
  const message = text === 'notFound' || /not found|no rows in result set/i.test(text) ? copy.notFound
    : text.includes('run log storage unavailable') ? copy.storageUnavailable : redactSip(text);
  return <div role="alert" className="text-xs wrap-anywhere text-destructive">
    {message}<Button size="sm" variant="ghost" onClick={retry}>{copy.retry}</Button>
  </div>;
}

function BaselinePicker({ run, onClose }: { run: Run; onClose: () => void }) {
  const { locale, messages: { runLogs: copy } } = useI18n();
  const ko = locale === 'ko';
  const [selected, setSelected] = useState<string>();
  const history = useInfiniteQuery({
    queryKey: ['runLogs', 'baselines', run.id],
    initialPageParam: run.startedAt,
    queryFn: ({ pageParam, signal }) => previousRunOptions(run, pageParam, signal),
    getNextPageParam: page => page.next || undefined,
    gcTime: 0,
  }, queryClient);
  const pages = history.data?.pages;
  const preferred = pages?.[0].preferred;
  const base = selected ?? preferred?.id;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium' });
  const option = (item: Run) => <SelectOption className="text-xs wrap-anywhere" key={item.id} value={item.id}>
    {item.scenarioName || item.id} · {date.format(item.startedAt)} · {copy[item.outcome as 'completed'] ?? item.outcome}
  </SelectOption>;
  const hasRuns = preferred || pages?.some(page => page.runs.length);
  return <>
    {history.isLoading && <p role="status">{copy.loading}</p>}
    {history.isError && <ComparisonError error={history.error} retry={() => void (history.isFetchNextPageError ? history.fetchNextPage() : history.refetch())} />}
    {history.isSuccess && !hasRuns && !history.hasNextPage && <p role="status" className="leading-5 text-muted-foreground">{ko
      ? '비교할 이전 실행이 없습니다. 같은 테스트를 다시 실행한 뒤 새 로그에서 비교하세요.'
      : 'No earlier finished runs. Run this test again, then compare from the new log.'}</p>}
    {hasRuns && !preferred && !selected && <p className="text-muted-foreground">{ko
      ? '같은 테스트의 이전 실행이 없습니다. 다른 실행을 기준으로 선택하세요.'
      : 'No previous run matched this test. Choose another baseline.'}</p>}
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      {hasRuns && <label className="grid min-w-0 flex-1 basis-56 gap-1 font-medium">{copy.baseRun}
        <SelectField className="h-8 bg-card px-2 text-xs font-normal" aria-label={copy.baseRun} value={base ?? ''} onValueChange={setSelected}>
          {!preferred && <SelectOption value="">{ko ? '기준 실행 선택' : 'Choose a baseline'}</SelectOption>}
          {preferred && option(preferred)}
          {pages?.map(page => page.runs.map(item => item.id === preferred?.id ? null : option(item)))}
        </SelectField>
      </label>}
      {history.hasNextPage && !history.isFetchNextPageError && <Button className="text-xs" variant="ghost" size="sm" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>
        {history.isFetchingNextPage ? copy.loading : copy.moreRuns}
      </Button>}
      {hasRuns && <Button className="text-xs" size="sm" disabled={!base} onClick={() => {
        void compareRunLogs({ baseRunId: base, otherRunId: run.id });
        onClose();
      }}>{ko ? '지표와 SIP 비교' : 'Compare metrics and SIP'}</Button>}
    </div>
  </>;
}

export function RunLogComparison() {
  const comparison = useRunLogStore(state => state.comparison);
  const { messages: { runLogs: copy, scenarioTest } } = useI18n();
  if (!comparison) return null;
  const { baseRunId, otherRunId, loading, error, retry } = comparison;
  return <Dialog open onOpenChange={open => { if (!open) useRunLogStore.setState({ comparison: null }); }}>
    <DialogContent className="operator-surface flex h-[92dvh] w-[96vw] max-w-[100rem] flex-col gap-0 overflow-hidden p-0">
      <DialogTitle className="operator-bar flex shrink-0 items-center gap-2 py-3.5 pr-10 pl-4 text-base">
        <GitCompareArrows aria-hidden className="size-4 text-[var(--accent-text)]" />{scenarioTest.historyCompare}
      </DialogTitle>
      <DialogDescription className="sr-only">{copy.baseRun} · {copy.otherRun} · {copy.compareLadders}</DialogDescription>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs sm:p-4">
        {loading && <p role="status" className="text-muted-foreground">{copy.loading}</p>}
        {error && retry && <ComparisonError error={error} retry={() => void compareRunLogs(retry)} />}
        {baseRunId && otherRunId && <ComparisonDetails key={`${baseRunId}:${otherRunId}`} baseRunId={baseRunId} otherRunId={otherRunId} />}
      </div>
    </DialogContent>
  </Dialog>;
}

function ComparisonDetails({ baseRunId, otherRunId }: { baseRunId: string; otherRunId: string }) {
  const { locale, messages: { runLogs: copy } } = useI18n();
  const [changedOnly, setChangedOnly] = useState(true);
  const [selected, setSelected] = useState('');
  const details = useQuery({
    queryKey: ['runLogs', 'comparisonRuns', baseRunId, otherRunId],
    queryFn: () => Promise.all([logApi.getRun(baseRunId), logApi.getRun(otherRunId)]),
    gcTime: 0,
  }, queryClient);
  const ladders = useQuery({
    queryKey: ['runLogs', 'comparisonCalls', baseRunId, otherRunId, changedOnly],
    queryFn: () => logApi.compareCalls(baseRunId, otherRunId, { changedOnly }),
    gcTime: 0,
  }, queryClient);
  const runs = details.data;
  const result = ladders.data;
  const pair = result?.pairs.find(item => item.key === selected) ?? result?.pairs.find(item => item.changed) ?? result?.pairs[0];
  const ko = locale === 'ko';
  if (details.isError) return <ComparisonError error={details.error} retry={() => void details.refetch()} />;
  return <>
    {runs && <RunLogComparisonSummary runs={runs} />}
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
      <h3 className="operator-section-title">{copy.compareLadders}</h3>
      {result && <p className="font-medium text-muted-foreground tabular-nums">{copy.comparisonCount.replace('{changed}', String(result.changed)).replace('{total}', String(result.total))}</p>}
      <label className="flex cursor-pointer items-center gap-2"><Checkbox checked={changedOnly} onCheckedChange={setChangedOnly} />{copy.changedOnly}</label>
      {result?.truncated && <p role="status" className="text-[var(--flow-event-ink)]">{copy.comparisonTruncated}</p>}
    </div>
    {(details.isLoading || ladders.isLoading) && <p role="status" className="text-muted-foreground">{copy.loading}</p>}
    {ladders.isError && <ComparisonError error={ladders.error} retry={() => void ladders.refetch()} />}
    {result && !result.pairs.length && <p role="status" className="operator-panel px-4 py-6 text-center leading-5 text-muted-foreground">
      {changedOnly && result.total > 0
        ? (ko ? 'SIP 래더에 변화가 없습니다. ‘변경된 통화만’을 해제하면 모든 통화를 볼 수 있습니다.' : 'No SIP ladder changes. Clear “Changed only” to inspect all calls.')
        : (ko ? '비교할 통화가 저장되지 않았습니다. 등록 메시지는 각 실행의 SIP 로그에서 확인하세요.' : 'No saved calls to compare. Check each run’s SIP log for registrations.')}
    </p>}
    {pair?.stepsTruncated && <p role="status" className="text-[var(--flow-event-ink)]">{copy.stepsTruncated}</p>}
    {result && pair && runs && <div className="operator-panel flex min-h-[26rem] flex-1 flex-col overflow-hidden lg:flex-row">
      <ul className="flex max-h-28 shrink-0 gap-1 overflow-auto border-b p-2 lg:block lg:max-h-none lg:w-52 lg:border-r lg:border-b-0">
        {result.pairs.map(item => <li key={item.key} className="w-44 shrink-0 lg:w-auto">
          <Button type="button" variant="ghost" size="custom" aria-pressed={pair.key === item.key}
            className="grid w-full justify-stretch gap-1 p-2 text-left text-xs font-normal whitespace-normal aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)]"
            onClick={() => setSelected(item.key)}>
            <span className="break-all font-mono">{redactSip(item.key)}</span>
            <span>{copy[item.base?.result as 'passed'] ?? item.base?.result ?? '—'} → {copy[item.other?.result as 'passed'] ?? item.other?.result ?? '—'}</span>
            {item.changed && <span className="w-fit rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">{copy.changed}</span>}
          </Button>
        </li>)}
      </ul>
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3 overflow-auto p-3 md:grid-cols-2 md:grid-rows-1">
        {runs.map((run, index) => <ComparisonSide key={`${pair.key}:${run.id}`} run={run} call={index ? pair.other : pair.base} steps={index ? pair.otherSteps : pair.baseSteps} otherSteps={index ? pair.baseSteps : pair.otherSteps} firstDifference={pair.firstDifference} label={index ? copy.otherRun : copy.baseRun} />)}
      </div>
    </div>}
  </>;
}

function ComparisonSide({ run, call, steps, otherSteps, firstDifference, label }: { run: Run; call?: Call | null; steps: string[]; otherSteps: string[]; firstDifference: number; label: string }) {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const data = useRunEvents(run, { sipOnly: true, includeAudio: true, sipCallId: call?.sipCallId }, !!call);
  const trace = useMemo(() => storedTrace(data.events), [data.events]);
  const loadRawMessage = useStoredRawMessage(run.id);
  return <section aria-label={label} className="flex min-h-72 min-w-0 flex-col gap-2 overflow-auto md:min-h-0">
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-1">
      <h4 className="text-xs font-semibold">{label}</h4>
      <RunLogCallLink runId={run.id} sipCallId={call?.sipCallId} />
    </div>
    {!call ? <p className="p-4 text-xs text-muted-foreground">{copy.missingCall}</p> : <>
      <p className="break-all font-mono text-xs">{redactSip(call.sipCallId)}</p>
      {data.error && <div role="alert" className="text-xs text-destructive">{data.error}<Button size="sm" variant="ghost" onClick={data.retry}>{copy.retry}</Button></div>}
      {data.loading && <p role="status" className="text-xs text-muted-foreground">{copy.loading}</p>}
      <ol className="shrink-0 border-y border-border py-2 text-xs font-mono">{steps.map((step, index) => {
        const different = firstDifference >= 0 && index >= firstDifference && (index === firstDifference || step !== otherSteps[index]);
        return <li key={index} data-different={different || undefined} className={cn('px-2 py-1', different && 'bg-amber-500/15 font-semibold text-amber-800 dark:text-amber-200')}>{step}</li>;
      })}</ol>
      <div className="flex min-h-80 flex-1 flex-col"><SipTimeline key={`${run.id}:${call.sipCallId}:${data.events[0]?.sequence ?? 0}`} callMessages={[]} {...trace} query={call.sipCallId} compact
        logRunId={run.id} running={run.outcome === 'running'}
        emptyMessage={copy.emptySip} noMatchingCalls={copy.emptySip} loadRawMessage={loadRawMessage} /></div>
      {(data.hasPrevious || !!data.next) && <div className="flex gap-2"><Button size="sm" variant="outline" disabled={!data.hasPrevious || data.loading} onClick={data.loadPrevious}>{copy.previous}</Button><Button size="sm" variant="outline" disabled={!data.next || data.loading} onClick={data.loadMore}>{copy.moreEvents}</Button></div>}
    </>}
  </section>;
}
