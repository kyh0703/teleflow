import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, AudioLines, ChevronRight, CircleAlert, FileText, MessagesSquare, Play, Search, X } from 'lucide-react';
import type { RecordingArchive } from '@/features/execution/components/recording-shelf';
import { formatMessage } from '@/lib/i18n/messages';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { logApi, type Call, type Run } from '../api';

const control = 'h-8 bg-card px-2 text-xs text-foreground shadow-none md:text-xs';
const results = ['failed', 'passed', 'incomplete'] as const;

export type CallView = 'rtp' | { responseCode: number };

interface CallListProps {
  run: Run;
  onShowCall: (id: string, view?: CallView) => void;
  archive?: RecordingArchive;
  onListen: (id: string) => void;
}

export function RunLogCalls({ run, onShowCall, archive, onListen }: CallListProps) {
  const { locale, messages } = useI18n();
  const { runLogs: copy, consoleInspector: inspector } = messages;
  const recordings = archive?.recordings;
  const recordingId = archive?.recordingId;
  const playable = useMemo(() => {
    if (!recordings) return;
    const byCall = new Map<string, string>();
    for (const recording of recordings) {
      if (recording.url && (recording.id === recordingId || !byCall.has(recording.sipCallId))) {
        byCall.set(recording.sipCallId, recording.id);
      }
    }
    return byCall;
  }, [recordings, recordingId]);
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
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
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
    <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-muted/40 px-3 py-2">
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" aria-hidden="true" />
        <Input type="search" className={cn(control, 'pl-8')} aria-label={copy.callSearch} placeholder={copy.callSearch} spellCheck={false} autoComplete="off" value={search} onChange={event => setSearch(event.target.value)} />
      </div>
      <SelectField className={cn(control, 'w-auto max-w-[40%]')} aria-label={copy.callResult} value={result} onValueChange={setResult}>
        <SelectOption value="">{copy.callResult}: {copy.all}</SelectOption>
        {results.map(value => <SelectOption key={value} value={value}>{copy[value]}</SelectOption>)}
      </SelectField>
      {(result || search) && <Button size="icon-sm" variant="ghost" aria-label={copy.resetFilters} title={copy.resetFilters} onClick={() => { setResult(''); setSearch(''); setQuery(''); }}><X /></Button>}
    </div>
    {error && <div role="alert" className="p-3 text-xs wrap-anywhere text-destructive">{error.includes('run log storage unavailable') ? copy.storageUnavailable : redactSip(error)}<Button size="sm" variant="ghost" onClick={() => void load(next)}>{copy.retry}</Button></div>}
    {loading && <p role="status" className="p-3 text-xs text-muted-foreground">{copy.loading}</p>}
    {pending && <p role="status" className="p-3 text-xs text-muted-foreground">{copy.callsPending}</p>}
    <div className="min-h-0 flex-1 overflow-auto">
      {!loading && !pending && !error && !calls.length && <p role="status" className="px-4 py-8 text-center text-xs text-muted-foreground">{copy.emptyCalls}</p>}
      {!!calls.length && (
        <ul className="divide-y divide-border/70">
          {calls.map((call) => {
            const failed = call.result === 'failed';
            const label = copy[call.result as typeof results[number]] ?? call.result;
            const infoId = `call-${encodeURIComponent(call.sipCallId)}`;
            const track = playable?.get(call.sipCallId);
            const callId = redactSip(call.sipCallId);
            const code = call.finalCode;
            return (
              <li key={call.sipCallId} className={cn('min-w-0 border-l-2 border-transparent hover:bg-muted/50', failed && 'border-l-destructive bg-destructive/[0.025]')}>
                <Button type="button" variant="ghost" size="custom" aria-label={callId} aria-describedby={infoId} title={formatMessage(inspector.timelineLink, { callId })} onClick={() => onShowCall(call.sipCallId)}
                  className="group grid w-full min-w-0 cursor-pointer justify-stretch gap-1 rounded-none px-3 pt-2.5 pb-1 text-left font-normal whitespace-normal focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <span id={infoId} className="flex min-w-0 flex-col gap-1.5">
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className={cn('rounded-md px-1.5 py-0.5 text-[11px] font-semibold',
                        failed ? 'bg-[var(--flow-failure-bg)] text-destructive' : call.result === 'passed'
                          ? 'bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]' : 'bg-muted text-muted-foreground')}>{label}</span>
                      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px] font-semibold tabular-nums">
                        <span className="truncate" title={call.fromUser}>{call.fromUser || '—'}</span>
                        <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="truncate" title={call.toUser}>{call.toUser || '—'}</span>
                      </span>
                      {call.finalCode ? <span className={cn('font-mono text-xs font-semibold', failed && 'text-destructive')}>SIP {call.finalCode}</span> : null}
                      <ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground group-hover:text-primary" />
                    </span>
                    {call.reason && <span className={cn('text-xs leading-5 wrap-anywhere', failed && 'text-destructive')}>{redactSip(call.reason)}</span>}
                  </span>
                  <span className="truncate font-mono text-[11px] text-[var(--accent-text)] group-hover:underline" title={callId}>{callId}</span>
                </Button>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 pb-2 text-[11px] text-muted-foreground tabular-nums">
                  <span className="inline-flex items-center gap-1" title={copy.messageCount}><MessagesSquare aria-hidden="true" className="size-3" /><span className="sr-only">{copy.messageCount}</span>{call.messages}</span>
                  {call.problems > 0 && <span className="inline-flex items-center gap-1 text-destructive"><CircleAlert aria-hidden="true" className="size-3" />{copy.problemsFound.replace('{count}', String(call.problems))}</span>}
                  {call.lastAt >= call.firstAt && <span>{((call.lastAt - call.firstAt) / 1000).toFixed(2)} s</span>}
                  <div className="ml-auto flex items-center gap-1">
                    {failed && !!code && <Button type="button" variant="secondary" size="xs" className="text-[var(--accent-text)]" title={`${inspector.openRaw} · SIP ${code}`}
                      aria-haspopup="dialog" aria-label={`${inspector.openRaw} · SIP ${code} · ${callId}`} onClick={() => onShowCall(call.sipCallId, { responseCode: code })}>
                      <FileText aria-hidden="true" />{locale === 'ko' ? '원문' : 'Raw'}
                    </Button>}
                    {track && <Button type="button" variant="outline" size="xs" className="text-foreground" title={inspector.rtp.listen}
                      aria-label={`${inspector.rtp.listen} · ${callId}`} onClick={() => onListen(track)}>
                      <Play aria-hidden="true" />{locale === 'ko' ? '녹취' : 'Listen'}
                    </Button>}
                    <Button type="button" variant="outline" size="xs" className="text-foreground" aria-label={formatMessage(inspector.rtp.open, { id: callId })} title={inspector.rtp.title}
                      onClick={() => onShowCall(call.sipCallId, 'rtp')}>
                      <AudioLines aria-hidden="true" />RTP
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
    {!!next && <div className="shrink-0 border-t border-border p-2"><Button size="sm" variant="outline" className="w-full" disabled={loading} onClick={() => void load(next)}>{copy.moreCalls}</Button></div>}
  </>;
}
