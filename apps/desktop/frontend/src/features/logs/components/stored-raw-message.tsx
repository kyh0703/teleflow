import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { RawSipMessagePanel } from '@/features/execution/components/raw-sip-message-panel';
import { getRowLogs, type TimelineRow } from '@/features/execution/components/execution-timeline-model';
import { useI18n } from '@/lib/i18n/provider';
import { logApi, type LogEvent } from '../api';

export function StoredRawMessage({ runId, row, events }: { runId: string; row: TimelineRow; events: LogEvent[] }) {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const [resolved, setResolved] = useState<TimelineRow | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setResolved(null);
    setError('');
    void Promise.all(getRowLogs(row).map(async (log) => {
      const event = events.find((item) => item.sequence === log.sequence);
      if (!event?.sipMessage?.hasRaw) return log;
      const raw = await logApi.getRawMessage(runId, event.sequence);
      return { ...log, sipMessage: { ...log.sipMessage!, raw } };
    })).then((logs) => {
      if (active) setResolved({ ...row, sent: logs.find((log) => log.id === row.sent?.id), received: logs.find((log) => log.id === row.received?.id) });
    }).catch((cause) => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [runId, row, events]);

  async function copyRaw(raw: string) {
    try { await navigator.clipboard.writeText(raw); toast.success(copy.copied); }
    catch (cause) { setError(String(cause)); }
  }

  return <div className="shrink-0">
    {error && <p role="alert" className="p-3 text-xs text-destructive">{error}</p>}
    {!resolved && !error && <p role="status" className="p-3 text-xs text-muted-foreground">{copy.loading}</p>}
    {resolved && <>
      <RawSipMessagePanel row={resolved} />
      <div className="flex flex-wrap gap-2 border-t border-border px-3 py-2">
        {getRowLogs(resolved).map((log) => log.sipMessage?.raw && <Button key={log.id} size="sm" variant="outline" aria-label={copy.copy} onClick={() => void copyRaw(log.sipMessage!.raw!)}>{copy.copy} · {log.sipMessage.direction === 'sent' ? 'TX' : 'RX'}</Button>)}
      </div>
    </>}
  </div>;
}
