import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowUpRight, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { focusSipSearch } from '@/features/execution/components/raw-sip-message-panel';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { cn } from '@/lib/utils';
import { logApi } from '../api';
import { openRunLog, useRunLogStore } from '../store/run-log-store';

const control = 'h-8 bg-card px-2 text-xs shadow-none md:text-xs';
const results = ['failed', 'passed', 'incomplete'] as const;

export function RunLogSearch({ active, scenarioId, children }: { active: boolean; scenarioId?: string; children: ReactNode }) {
  const { messages, locale } = useI18n();
  const copy = messages.runLogs;
  const label = scenarioId ? (locale === 'ko' ? '현재 시나리오의 통화 검색' : 'Search calls in this scenario') : copy.allCallSearch;
  const field = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState('');
  const [debounced, setDebounced] = useState('');
  const [result, setResult] = useState('');
  const revision = useRunLogStore((state) => state.revision);
  const text = input.trim();
  const searchable = /^../u.test(text);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(text), 250);
    return () => window.clearTimeout(timer);
  }, [text]);
  const query = searchable && text === debounced ? text : '';
  const search = useInfiniteQuery({
    queryKey: ['runLogs', 'search', scenarioId, query, result, revision],
    enabled: active && !!query,
    gcTime: 0,
    initialPageParam: '',
    queryFn: ({ pageParam }) => logApi.searchCalls({ query, ...(scenarioId && { scenarioId }), ...(result && { result }), ...(pageParam && { before: pageParam }), limit: 100 }),
    getNextPageParam: (page) => page.next || undefined,
  }, queryClient);
  const pages = search.data?.pages;
  const error = search.isError ? String(search.error) : '';

  if (!active) return null;

  function changeInput(value: string) {
    setInput(value);
    if (!value) setResult('');
  }

  return <section className="flex min-h-0 flex-1 flex-col" onKeyDown={focusSipSearch}>
    <div className="grid shrink-0 gap-1.5 border-b border-border bg-card/80 px-3 py-2.5">
      <label className="text-xs font-medium" htmlFor="all-run-call-search">{label}</label>
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" aria-hidden="true" />
          <Input ref={field} id="all-run-call-search" type="search" aria-label={label} aria-describedby={!searchable ? 'all-run-call-hint' : undefined}
            className={cn(control, 'pl-8 [&::-webkit-search-cancel-button]:hidden', input && 'pr-8')}
            spellCheck={false} autoComplete="off" value={input} placeholder={copy.allCallPlaceholder} onChange={event => changeInput(event.target.value)} />
          {input && <Button size="icon-xs" variant="ghost" className="absolute top-1 right-1 text-muted-foreground"
            aria-label={messages.consoleInspector.clearSearch} title={messages.consoleInspector.clearSearch}
            onClick={() => { changeInput(''); field.current?.focus(); }}><X /></Button>}
        </div>
        {(searchable || result) && <SelectField className={cn(control, 'w-auto max-w-[40%]')} aria-label={copy.callResult} value={result} onValueChange={setResult}>
          <SelectOption value="">{copy.callResult}: {copy.all}</SelectOption>
          {results.map(value => <SelectOption key={value} value={value}>{copy[value]}</SelectOption>)}
        </SelectField>}
      </div>
      {!searchable && <p id="all-run-call-hint" className="text-[11px] leading-4 text-muted-foreground">{copy.callSearchHint}</p>}
    </div>
    {!searchable ? children : <div className="min-h-0 flex-1 overflow-auto bg-card" aria-busy={search.isFetching || !query}>
      {(!query || search.isLoading) && <p role="status" className="p-3 text-xs text-muted-foreground">{copy.loading}</p>}
      {search.isSuccess && !pages?.[0].hits.length && <p role="status" className="px-4 py-8 text-center text-xs text-muted-foreground">{copy.emptyCallSearch}</p>}
      {!!pages?.[0].hits.length && <ul aria-label={label} className="divide-y divide-border/70">
        {pages.map(page => page.hits.map(({ run, call, method, matchedEndpoint }) => <li key={`${run.id}:${call.sipCallId}`}>
          <Button type="button" variant="ghost" size="custom" className="group grid w-full min-w-0 cursor-pointer justify-stretch gap-1.5 rounded-none px-3 py-2.5 text-left text-xs font-normal whitespace-normal hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" onClick={() => openRunLog({ runId: run.id, sipCallId: call.sipCallId })}>
            <span className="flex min-w-0 items-center gap-2">
              {method && <strong className="shrink-0 font-mono text-[var(--accent-text)]">{method}</strong>}
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold tabular-nums">{redactSip(call.fromUser || '—')} → {redactSip(call.toUser || '—')}</span>
              <span className={cn('shrink-0 font-medium', call.result === 'failed' ? 'text-destructive' : call.result === 'passed' ? 'text-[var(--flow-success-text)]' : 'text-muted-foreground')}>
                {copy[call.result as typeof results[number]] ?? call.result}{call.finalCode ? ` · ${call.finalCode}` : ''}
              </span>
              <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-hover:text-[var(--accent-text)]" />
            </span>
            {matchedEndpoint && <span className="font-mono font-medium wrap-anywhere">{redactSip(matchedEndpoint)}</span>}
            <span className="truncate font-mono text-[var(--accent-text)] group-hover:underline" title={redactSip(call.sipCallId)}>{redactSip(call.sipCallId)}</span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
              <span className="min-w-0 truncate font-medium">{run.scenarioName || run.id}</span>
              <span>{copy[run.outcome as 'completed'] ?? run.outcome}</span>
              <time className="ml-auto tabular-nums">{new Date(run.startedAt).toLocaleString(locale)}</time>
            </span>
          </Button>
        </li>))}
      </ul>}
      {search.isError && <div role="alert" className="p-3 text-xs wrap-anywhere text-destructive">
        {error.includes('run log storage unavailable') ? copy.storageUnavailable : redactSip(error)}
        <Button size="sm" variant="ghost" disabled={search.isFetching} onClick={() => void (search.isFetchNextPageError ? search.fetchNextPage() : search.refetch())}>{copy.retry}</Button>
      </div>}
      {search.hasNextPage && !search.isFetchNextPageError && <div className="p-2"><Button className="w-full" size="sm" variant="outline" disabled={search.isFetching} onClick={() => void search.fetchNextPage()}>{search.isFetchingNextPage ? copy.loading : copy.loadMore}</Button></div>}
    </div>}
  </section>;
}
