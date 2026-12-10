import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { logApi, type CallHit } from '../api';
import { openRunLog } from '../store/run-log-store';

export function RunLogSearch() {
  const { messages, locale } = useI18n();
  const copy = messages.runLogs;
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<CallHit[]>([]);
  const [next, setNext] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    setHits([]); setNext(''); setError(''); setLoading(false); setQuery('');
    const timer = window.setTimeout(() => setQuery(input.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [input]);
  const load = useCallback(async (before = '') => {
    if (query.length < 2) return;
    const request = ++generation.current;
    setLoading(true); setError('');
    try {
      const page = await logApi.searchCalls({ query, ...(before ? { before } : {}), limit: 100 });
      if (request !== generation.current) return;
      setHits((current) => before ? [...current, ...page.hits] : page.hits);
      setNext(page.next ?? '');
    } catch (cause) { if (request === generation.current) setError(String(cause)); }
    finally { if (request === generation.current) setLoading(false); }
  }, [query]);
  useEffect(() => {
    void load();
    return () => { generation.current++; };
  }, [load]);
  return <section className="shrink-0 border-b border-border">
    <div className="grid gap-2 p-3">
      <label className="text-xs font-medium" htmlFor="all-run-call-search">{copy.allCallSearch}</label>
      <input id="all-run-call-search" type="search" aria-label={copy.allCallSearch} className="h-8 rounded-md border border-input bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={input} placeholder={copy.callSearch} onChange={(event) => setInput(event.target.value)} />
      {input.trim().length < 2 && <p className="text-xs text-muted-foreground">{copy.callSearchHint}</p>}
      {loading && <p role="status" className="text-xs text-muted-foreground">{copy.loading}</p>}
      {error && <div role="alert" className="text-xs text-destructive">{error.includes('run log storage unavailable') ? copy.storageUnavailable : error}<Button size="sm" variant="ghost" onClick={() => void load()}>{copy.retry}</Button></div>}
      {query.length >= 2 && !loading && !error && !hits.length && <p className="text-xs text-muted-foreground">{copy.emptyCalls}</p>}
    </div>
    {!!hits.length && <ul className="max-h-72 overflow-auto border-t border-border">{hits.map((hit) => <li key={`${hit.run.id}:${hit.call.sipCallId}`} className="border-b border-border/60 last:border-0">
      <button className="grid w-full gap-1 p-3 text-left text-xs hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" onClick={() => openRunLog({ runId: hit.run.id, sipCallId: hit.call.sipCallId })}>
        <span className="font-medium">{hit.run.scenarioName || hit.run.id}</span>
        <span className="text-muted-foreground">{new Date(hit.run.startedAt).toLocaleString(locale)} · {copy[hit.run.outcome as 'completed'] ?? hit.run.outcome}</span>
        <span className="break-all font-mono text-primary">{hit.call.sipCallId}</span>
        <span>{copy[hit.call.result as 'passed'] ?? hit.call.result} · {hit.call.fromUser || '—'} → {hit.call.toUser || '—'} · {hit.call.finalCode || '—'}</span>
      </button>
    </li>)}</ul>}
    {!!next && <div className="p-2"><Button className="w-full" size="sm" variant="outline" disabled={loading} onClick={() => void load(next)}>{copy.loadMore}</Button></div>}
  </section>;
}
