import { runTransientMutation } from '@/lib/query-client';
import { SendMonitorAlert } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';

type MonitorAlert = {
  kind: 'schedule' | 'registration' | 'media' | 'failover';
  runId?: string;
  at: number;
};

export function sendMonitorAlert({ kind, runId = '', at }: MonitorAlert): Promise<void> {
  return runTransientMutation(['monitor-alerts', 'send'], async () => {
    await SendMonitorAlert(kind, runId, at);
  });
}
