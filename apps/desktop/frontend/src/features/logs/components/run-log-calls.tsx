import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { logApi, type Call, type Run } from '../api';

const control = 'h-8 min-w-0 rounded-md border border-input bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const results = ['failed', 'passed', 'incomplete'] as const;

export function RunLogCalls({ run, onShowCall }: { run: Run; onShowCall: (id: string) => void }) {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const [result, setResult] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [calls, setCalls] = useState<Call[]>([]);
  const [next, setNext] = useState('');
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async (after = '') => {
    const request = ++generation.current;
    setLoading(true);
    setError('');
    if (!after) { setCalls([]); setNext(''); setPending(false); }
    try {
      const page = await logApi.listCalls(run.id, { ...(result ? { result } : {}), ...(query ? { query } : {}), ...(after ? { after } : {}), limit: 500 });
      if (request !== generation.current) return;
      setCalls((current) => after ? [...current, ...page.calls] : page.calls);
      setNext(page.next ?? '');
      setPending(page.pending ?? false);
    } catch (cause) {
      if (request === generation.current) setError(String(cause));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [run.id, result, query]);

  useEffect(() => {
    void load();
    return () => { generation.current++; };
  }, [load, run.outcome]);

  return <>
    <div className="flex shrink-0 flex-wrap gap-2 border-b border-border p-3">
      <select className={control} aria-label={copy.callResult} value={result} onChange={(event) => setResult(event.target.value)}>
        <option value="">{copy.all}</option>{results.map((value) => <option key={value} value={value}>{copy[value]}</option>)}
      </select>
      <input type="search" className={cn(control, 'flex-1')} aria-label={copy.callSearch} placeholder={copy.callSearch} value={search} onChange={(event) => setSearch(event.target.value)} />
    </div>
    {error && <div role="alert" className="p-3 text-xs text-destructive">{error.includes('run log storage unavailable') ? copy.storageUnavailable : error}<Button size="sm" variant="ghost" onClick={() => void load()}>{copy.retry}</Button></div>}
    {loading && <p role="status" className="p-3 text-xs text-muted-foreground">{copy.loading}</p>}
    {pending && <p role="status" className="p-3 text-xs text-muted-foreground">{copy.callsPending}</p>}
    <div className="min-h-0 flex-1 overflow-auto">
      {!loading && !pending && !error && !calls.length && <p className="p-6 text-center text-xs text-muted-foreground">{copy.emptyCalls}</p>}
      {!!calls.length && <table className="w-full border-collapse text-left text-[11px]">
        <thead className="sticky top-0 bg-muted text-muted-foreground"><tr>{[copy.callResult, copy.callId, copy.endpoints, copy.finalCode, copy.reason, copy.messageCount, copy.problemCount].map((heading) => <th key={heading} className="whitespace-nowrap px-2 py-2 font-medium">{heading}</th>)}</tr></thead>
        <tbody>{calls.map((call) => <tr key={call.sipCallId} className="cursor-pointer border-b border-border/60 align-top hover:bg-muted/40" onClick={() => onShowCall(call.sipCallId)}>
          <td className="px-2 py-2"><span className={cn('rounded px-1.5 py-0.5 font-medium', call.result === 'failed' ? 'bg-destructive/10 text-destructive' : call.result === 'passed' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/10 text-amber-700 dark:text-amber-300')}>{copy[call.result as typeof results[number]] ?? call.result}</span></td>
          <td className="px-2 py-2"><button className="max-w-48 truncate font-mono text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring" title={call.sipCallId} onClick={(event) => { event.stopPropagation(); onShowCall(call.sipCallId); }}>{call.sipCallId}</button></td>
          <td className="whitespace-nowrap px-2 py-2">{call.fromUser || '—'} → {call.toUser || '—'}</td>
          <td className="px-2 py-2 tabular-nums">{call.finalCode || '—'}</td>
          <td className="min-w-32 break-words px-2 py-2">{call.reason || '—'}</td>
          <td className="px-2 py-2 tabular-nums">{call.messages}</td><td className="px-2 py-2 tabular-nums">{call.problems}</td>
        </tr>)}</tbody>
      </table>}
    </div>
    {!!next && <div className="shrink-0 border-t border-border p-2"><Button size="sm" variant="outline" className="w-full" disabled={loading} onClick={() => void load(next)}>{copy.moreCalls}</Button></div>}
  </>;
}
