import {
  formatRawLogTitle,
  formatTime,
  getRowLogs,
  type TimelineRow,
} from './execution-timeline-model';

interface RawSipMessagePanelProps {
  row: TimelineRow | null;
}

export function RawSipMessagePanel({ row }: RawSipMessagePanelProps) {
  if (!row) {
    return null;
  }

  return (
    <div className="max-h-64 shrink-0 overflow-auto border-t border-border bg-[#fafafc] p-3 dark:bg-[#161617]">
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="text-xs font-semibold text-foreground">Raw SIP Message</span>
        <span className="text-[10px] text-muted-foreground">
          {formatTime(row.timestamp)}
        </span>
      </div>
      <div className="space-y-3">
        {getRowLogs(row).map((log) => (
          <section key={log.id} className="rounded-md border border-border bg-background">
            <div className="border-b border-border px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground">
              {formatRawLogTitle(log)}
            </div>
            {log.sipMessage?.raw ? (
              <pre className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-[11px] leading-5 text-foreground">
                {log.sipMessage.raw}
              </pre>
            ) : (
              <div className="px-3 py-2 text-xs text-muted-foreground">Raw SIP unavailable</div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
