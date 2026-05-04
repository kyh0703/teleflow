import { useEffect, useRef, useState } from 'react';
import {
  useExecutionActionLogs,
  useExecutionLastRunResult,
  useExecutionStatus,
} from '../store/execution-store';
import type { ActionLog, ActionLogSource } from '../types/execution';

const logLevelStyles: Record<string, string> = {
  info: 'text-foreground',
  warning: 'text-[#8a5a00] dark:text-[#ffd48a]',
  error: 'text-destructive',
};

const sourceBadgeStyles: Record<ActionLogSource, string> = {
  action: 'bg-primary/[0.10] text-[var(--accent-text)]',
  backend: 'bg-[#ededf2] text-[#1d1d1f] dark:bg-[#2a2a2d] dark:text-white',
  library: 'bg-[#ededf2] text-[#6e6e73] dark:bg-[#2a2a2d] dark:text-white/72',
  sip: 'bg-primary/[0.10] text-[var(--accent-text)]',
};

const sourceBadgeLabels: Record<ActionLogSource, string> = {
  action: 'ACTION',
  backend: 'BACKEND',
  library: 'LIB',
  sip: 'SIP',
};

function formatTimestamp(timestamp: number): string {
  try {
    const date = new Date(timestamp);
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    const seconds = date.getSeconds().toString().padStart(2, '0');
    const ms = date.getMilliseconds().toString().padStart(3, '0');
    return `${hours}:${minutes}:${seconds}.${ms}`;
  } catch {
    return String(timestamp);
  }
}

function formatSIPDetails(log: ActionLog): string {
  if (!log.sipMessage) {
    return '';
  }

  const directionLabel = log.sipMessage.direction === 'sent' ? 'Send' : 'Recv';
  const label =
    log.sipMessage.messageType === 'response' && log.sipMessage.responseCode
      ? `${log.sipMessage.responseCode}${log.sipMessage.reasonPhrase ? ` ${log.sipMessage.reasonPhrase}` : ''}`
      : log.sipMessage.method || (log.sipMessage.responseCode ? String(log.sipMessage.responseCode) : '');

  const parts = [
    `[${directionLabel}]`,
    label,
    log.sipMessage.direction === 'sent' ? '->' : '<-',
    log.sipMessage.callId ? `call=${log.sipMessage.callId}` : '',
    log.sipMessage.note ? `note=${log.sipMessage.note}` : '',
  ].filter(Boolean);

  return parts.join(' ');
}

function resolveDisplaySource(log: ActionLog): ActionLogSource {
  if (log.sipMessage && log.source === 'library') {
    return 'sip';
  }

  return log.source;
}

function formatInstanceBadge(log: ActionLog): string {
  return log.instanceLabel || log.instanceId || 'system';
}

export function ExecutionLog() {
  const actionLogs = useExecutionActionLogs();
  const lastRunResult = useExecutionLastRunResult();
  const status = useExecutionStatus();
  const endRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);

  // Log level filtering
  const [activeFilters, setActiveFilters] = useState<Set<string>>(
    new Set(['info', 'warning', 'error'])
  );

  const toggleFilter = (level: string) => {
    setActiveFilters((prev) => {
      const next = new Set(prev);
      if (next.has(level)) {
        next.delete(level);
      } else {
        next.add(level);
      }
      return next;
    });
  };

  // Filter logs based on active filters
  const filteredLogs = actionLogs.filter((log) => activeFilters.has(log.level));
  const lastRunSummary =
    status !== 'running' && lastRunResult
      ? lastRunResult.outcome === 'failed'
        ? `Last failed${lastRunResult.failedNodeId ? ` at ${lastRunResult.failedNodeId}` : ''}${
            lastRunResult.failureReason ? `: ${lastRunResult.failureReason}` : ''
          }`
        : 'Last completed'
      : null;

  // Check if user is at bottom (for smart auto-scroll)
  const checkIfAtBottom = () => {
    if (!scrollContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
    setIsAtBottom(scrollHeight - scrollTop - clientHeight < 10);
  };

  // Auto-scroll to bottom when new logs arrive (only if user is at bottom)
  useEffect(() => {
    if (isAtBottom && endRef.current) {
      endRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [actionLogs, isAtBottom]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-border bg-[#f5f5f7] px-3 py-1 dark:bg-[#1d1d1f]">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1">
            <button
              onClick={() => toggleFilter('info')}
              className={`px-1.5 py-0.5 text-[10px] rounded transition-colors ${
                activeFilters.has('info')
                  ? 'bg-primary text-white'
                  : 'bg-[#ededf2] text-muted-foreground dark:bg-[#2a2a2d]'
              }`}
              title="Toggle info logs"
            >
              INFO
            </button>
            <button
              onClick={() => toggleFilter('warning')}
              className={`px-1.5 py-0.5 text-[10px] rounded transition-colors ${
                activeFilters.has('warning')
                  ? 'bg-[#6e6e73] text-white'
                  : 'bg-[#ededf2] text-muted-foreground dark:bg-[#2a2a2d]'
              }`}
              title="Toggle warning logs"
            >
              WARN
            </button>
            <button
              onClick={() => toggleFilter('error')}
              className={`px-1.5 py-0.5 text-[10px] rounded transition-colors ${
                activeFilters.has('error')
                  ? 'bg-[#b42318] text-white'
                  : 'bg-[#ededf2] text-muted-foreground dark:bg-[#2a2a2d]'
              }`}
              title="Toggle error logs"
            >
              ERROR
            </button>
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          {lastRunSummary ? (
            <span
              className={`max-w-[360px] truncate rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                lastRunResult?.outcome === 'failed'
                  ? 'border-red-300 bg-red-50 text-red-800'
                  : 'border-green-300 bg-green-50 text-green-800'
              }`}
              title={lastRunSummary}
            >
              {lastRunSummary}
            </span>
          ) : null}
          <span className="shrink-0 text-xs text-muted-foreground">
            {filteredLogs.length} / {actionLogs.length} entries
          </span>
        </div>
      </div>
      <div
        ref={scrollContainerRef}
        onScroll={checkIfAtBottom}
        className="min-h-0 flex-1 overflow-y-auto p-2 text-left font-mono text-xs"
      >
        {filteredLogs.length === 0 ? (
          <div className="flex h-full min-h-[120px] items-center justify-center py-3 text-left text-sm text-muted-foreground">
            No execution logs yet.
          </div>
        ) : null}
        {filteredLogs.map((log) => {
          const displaySource = resolveDisplaySource(log);
          const isSIPLog = displaySource === 'sip' && Boolean(log.sipMessage);

          return (
            <div
              key={log.id}
              className={`block w-full py-0.5 text-left ${logLevelStyles[log.level] || logLevelStyles.info}`}
            >
              <span className="text-muted-foreground">{formatTimestamp(log.timestamp)}</span>
              {' '}
              <span
                className={`inline-block rounded px-1 py-px text-[10px] font-semibold ${
                  sourceBadgeStyles[displaySource]
                }`}
              >
                {sourceBadgeLabels[displaySource]}
              </span>
              {' '}
              <span className="text-[var(--accent-text)]" title={log.instanceId || 'system'}>[{formatInstanceBadge(log)}]</span>
              {!isSIPLog ? (
                <>
                  {' '}
                  <span className="text-[#6e6e73] dark:text-white/68">[{log.nodeId || 'system'}]</span>
                </>
              ) : null}
              {!isSIPLog && log.callId ? (
                <>
                  {' '}
                  <span className="text-[#6e6e73] dark:text-white/68">[call:{log.callId}]</span>
                </>
              ) : null}
              {' '}
              {isSIPLog ? (
                <span className="text-[var(--accent-text)]">{formatSIPDetails(log)}</span>
              ) : (
                <>
                  {log.message}
                  {log.sipMessage && (
                    <span className="text-[var(--accent-text)]">
                      {' '}
                      {formatSIPDetails(log)}
                    </span>
                  )}
                </>
              )}
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
    </div>
  );
}
