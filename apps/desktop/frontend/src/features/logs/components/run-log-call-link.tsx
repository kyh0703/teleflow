import { useI18n } from '@/lib/i18n/provider';
import { openRunLog } from '../store/run-log-store';

export function RunLogCallLink({ runId, sipCallId }: { runId?: string; sipCallId?: string }) {
  const { messages } = useI18n();
  if (!runId || !sipCallId) return null;
  return <button type="button" className="ml-2 text-left text-[11px] text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring" onClick={() => openRunLog({ runId, sipCallId })}>{messages.runLogs.openCall}</button>;
}
