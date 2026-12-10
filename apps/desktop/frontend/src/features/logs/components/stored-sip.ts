import type { ActionLog, SIPMessageDetail } from '@/features/execution/types/execution';
import type { LogEvent } from '../api';

export function toActionLog(event: LogEvent): ActionLog {
  return {
    id: String(event.sequence), sequence: event.sequence, timestamp: event.timestamp,
    nodeId: event.nodeId, instanceId: event.instanceId, instanceLabel: event.instanceLabel,
    callId: event.callId, message: event.message,
    level: event.level === 'error' ? 'error' : event.level === 'warning' || event.level === 'warn' ? 'warning' : 'info',
    source: 'sip', sipMessage: event.sipMessage as unknown as SIPMessageDetail,
  };
}
