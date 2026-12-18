import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, CircleX, Info, Logs, Pause, Play, Search, SearchX, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupInput } from '@/components/ui/input-group';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { useExecutionStatus, useExecutionStore } from '../store/execution-store';
import type { ActionLog } from '../types/execution';
import { ConsoleLogEntry, matchesLog } from './console-log-entry';
import { getEffectiveCallId } from './execution-timeline-model';

const filters = ['all', 'info', 'warning', 'error'] as const;
const icons = { info: Info, warning: CircleAlert, error: CircleX };
const inactive: ActionLog[] = [];
type Filter = (typeof filters)[number];
type PausePoint = { last?: ActionLog; manual: boolean };

function selectLogs(logs: ActionLog[], query: string, level: Filter) {
  const counts = { all: 0, info: 0, warning: 0, error: 0 };
  const rows: ActionLog[] = !query && level === 'all' ? logs : [];
  for (const log of logs) {
    if (query && !matchesLog(log, query)) continue;
    counts[log.level]++;
    counts.all++;
    if (rows !== logs && (level === 'all' || level === log.level)) rows.push(log);
  }
  return { counts, rows };
}

interface ExecutionLogProps {
  onOpenTimeline?: (callId: string) => void;
}

export function ExecutionLog({ onOpenTimeline }: ExecutionLogProps) {
  const { messages: { consoleInspector: copy } } = useI18n();
  const running = useExecutionStatus() === 'running';
  const logs = useExecutionStore((state) => state.actionLogs);
  const calls = useExecutionStore((state) => onOpenTimeline ? state.callMessages : inactive);
  const registers = useExecutionStore((state) => onOpenTimeline ? state.registerMessages : inactive);
  const legacy = useExecutionStore((state) => onOpenTimeline && !calls.length && !registers.length ? state.sipMessages : inactive);
  const available = useMemo(() => {
    const ids = new Set<string>();
    for (const stream of [calls, registers, legacy]) {
      for (const message of stream) {
        const id = getEffectiveCallId(message);
        if (id) ids.add(id);
      }
    }
    return ids;
  }, [calls, registers, legacy]);
  const [search, setSearch] = useState('');
  const [level, setLevel] = useState<Filter>('all');
  const [pause, setPause] = useState<PausePoint | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const viewport = useRef<HTMLOListElement>(null);
  const query = search.trim().toLowerCase();
  const { rows, counts } = useMemo(() => selectLogs(logs, query, level), [logs, query, level]);
  const unread = pause ? logs.length - (pause.last ? logs.lastIndexOf(pause.last) + 1 : 0) : 0;

  useLayoutEffect(() => {
    const stream = viewport.current;
    if (stream && !pause) stream.scrollTop = stream.scrollHeight;
  }, [rows, pause]);

  const FollowIcon = pause ? Play : Pause;
  const followLabel = pause ? copy.resume : copy.pause;
  const EmptyIcon = logs.length ? SearchX : Logs;
  return (
    <div className="@container/log flex h-full min-h-0 flex-col" onKeyDown={(event) => {
      if (event.key === 'f' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.stopPropagation();
        input.current?.focus();
        input.current?.select();
      }
    }}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-muted/40 px-2 py-1.5 @min-[36rem]/log:px-3">
        <div role="group" aria-label={copy.severity} className="flex max-w-full gap-0.5 overflow-x-auto @max-[25rem]/log:order-last @max-[25rem]/log:w-full">
          {filters.map((filter) => {
            const Icon = filter === 'all' ? null : icons[filter];
            return (
              <Button key={filter} type="button" variant="ghost" size="custom" aria-pressed={level === filter} title={copy.level[filter]}
                onClick={() => setLevel(filter)}
                className={cn('h-7 gap-1 border border-transparent px-1.5 text-xs text-muted-foreground hover:bg-accent focus-visible:ring-inset aria-pressed:border-primary/30 aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)]',
                  filter === 'warning' && 'aria-pressed:border-[var(--flow-event-ink)]/40 aria-pressed:bg-[var(--flow-event)] aria-pressed:text-[var(--flow-event-ink)]',
                  filter === 'error' && 'aria-pressed:border-destructive/40 aria-pressed:bg-destructive/10 aria-pressed:text-destructive')}>
                {Icon && <Icon aria-hidden="true" className={cn('size-3.5', filter === 'warning' && 'text-[var(--flow-event-ink)]', filter === 'error' && 'text-destructive')} />}
                <span className={filter === 'all' ? undefined : '@max-[22rem]/log:sr-only @min-[25rem]/log:@max-[37rem]/log:sr-only'}>{copy.level[filter]}</span>{' '}
                <span className="font-mono text-[11px] tabular-nums">{counts[filter]}</span>
              </Button>
            );
          })}
        </div>
        <InputGroup className="ml-auto h-7 min-w-24 flex-1 gap-1.5 bg-background px-2 text-muted-foreground @min-[36rem]/log:max-w-96">
          <Search aria-hidden="true" className="size-3.5 shrink-0" />
          <InputGroupInput ref={input} type="search" aria-label={copy.search} aria-keyshortcuts="Control+f Meta+f" placeholder={copy.searchHint}
            autoComplete="off" spellCheck={false} value={search} onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing && search) {
                event.preventDefault();
                event.stopPropagation();
                setSearch('');
              }
            }}
            className="h-full p-0 text-xs text-foreground md:text-xs [&::-webkit-search-cancel-button]:hidden" />
          {search && <Button type="button" variant="ghost" size="custom" aria-label={copy.clearSearch} className="rounded hover:text-foreground"
            onClick={() => { setSearch(''); input.current?.focus(); }}><X aria-hidden="true" className="size-4" /></Button>}
        </InputGroup>
        <Button type="button" variant={pause ? 'default' : 'ghost'} size="xs" title={followLabel} aria-label={followLabel}
          aria-description={unread > 0 ? formatMessage(copy.unread, { count: unread }) : undefined}
          onClick={() => setPause(pause ? null : { last: logs.at(-1), manual: true })}
          className={cn('h-7 gap-1.5 rounded-md', !pause && 'text-[var(--accent-text)] hover:bg-accent')}>
          <FollowIcon aria-hidden="true" className="size-3.5" />
          <span className="@min-[25rem]/log:@max-[44rem]/log:sr-only @max-[19rem]/log:sr-only">{pause ? copy.paused : copy.following}</span>
          {unread > 0 && <span className="font-mono tabular-nums">+{unread}</span>}
        </Button>
      </div>
      {!rows.length ? (
        <div className="flex min-h-0 flex-1 flex-wrap items-center justify-center gap-2 overflow-auto px-3 py-1 text-center text-xs text-muted-foreground">
          <EmptyIcon aria-hidden="true" className="size-4 shrink-0" />
          <span role="status">{logs.length ? copy.noResults : running ? copy.waitingLogs : copy.emptyLogs}</span>
          {logs.length > 0 && <Button type="button" variant="link" size="custom" className="rounded text-xs underline underline-offset-2"
            onClick={() => { setLevel('all'); setSearch(''); input.current?.focus(); }}>{copy.reset}</Button>}
        </div>
      ) : (
        <ol ref={viewport} aria-label={copy.logs} tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          onScroll={(event) => {
            const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
            if (pause?.manual) return;
            if (scrollHeight - scrollTop - clientHeight < 10) setPause(null);
            else if (!pause) setPause({ last: logs.at(-1), manual: false });
          }}>
          {rows.map((log) => {
            const callId = getEffectiveCallId(log);
            return <ConsoleLogEntry key={log.sequence == null ? log.id : `${log.id}:${log.sequence}`} log={log}
              onOpenTimeline={callId && available.has(callId) ? onOpenTimeline : undefined} />;
          })}
        </ol>
      )}
    </div>
  );
}
