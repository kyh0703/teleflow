import { useCallback } from 'react';
import type { ActionLog, SIPMessageDetail } from '@/features/execution/types/execution';
import { trafficKey } from '@/features/execution/lib/rtp-traffic';
import type { MediaIndex } from '@/features/execution/lib/call-evidence';
import { logApi, type LogEvent } from '../api';

export function useStoredRawMessage(runId: string) {
  return useCallback((log: ActionLog) => {
    if (log.sipMessage?.hasRaw !== true || log.sequence === undefined) return Promise.resolve(undefined);
    return logApi.getRawMessage(runId, log.sequence);
  }, [runId]);
}

export function storedTrace(events: LogEvent[]) {
  const sipMessages: ActionLog[] = [];
  const actionLogs: ActionLog[] = [];
  const savedMedia: MediaIndex = {};
  for (const event of events) {
    if (event.rtpDiagnostics) {
      const { sipCallId, media, sent, received } = event.rtpDiagnostics;
      savedMedia[trafficKey(event.instanceId, sipCallId)] = {
        instanceId: event.instanceId, sipCallId, timestamp: event.timestamp, media, sent, received,
        rxEnabled: media.rxEnabled === true, rxActive: false, final: true,
      };
    } else if (event.negotiatedAudio) actionLogs.push(toActionLog(event));
    else if (event.sipMessage) sipMessages.push(toActionLog(event));
  }
  return { sipMessages, actionLogs, savedMedia };
}

function toActionLog(event: LogEvent): ActionLog {
  return {
    id: String(event.sequence), sequence: event.sequence, timestamp: event.timestamp,
    nodeId: event.nodeId, instanceId: event.instanceId, instanceLabel: event.instanceLabel,
    callId: event.callId, message: event.message,
    level: event.level === 'error' ? 'error' : event.level === 'warning' || event.level === 'warn' ? 'warning' : 'info',
    source: event.negotiatedAudio ? 'action' : 'sip',
    sipMessage: event.sipMessage as unknown as SIPMessageDetail,
    negotiatedAudio: event.negotiatedAudio ?? undefined,
  };
}
