import { afterEach, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useOperatorAlerts } from './use-operator-alerts';
import { usePhone } from './phone-session';
import { useExecutionStore } from '../execution/store/execution-store';
import { nextTraffic, trafficKey } from '../execution/lib/rtp-traffic';
import { sendMonitorAlert } from '../alerts/monitor-alerts';
import { toast } from 'sonner';

vi.mock('../alerts/monitor-alerts', () => ({ sendMonitorAlert: vi.fn(async () => {}) }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));
afterEach(() => {
  useExecutionStore.getState().actions.reset();
  usePhone.setState({ registrars: {} });
  vi.clearAllMocks();
});

it('warns once per RX outage and rearms on recovery without exporting Call-ID or addresses', () => {
  const key = trafficKey('4000', 'sensitive');
  useExecutionStore.setState({ status: 'running', logRunId: 'run' });
  renderHook(useOperatorAlerts);
  const sample = {
    instanceId: '4000',
    sipCallId: 'sensitive',
    rxEnabled: true,
    rxActive: true,
    final: false,
    timestamp: 1000,
    received: 0,
    sent: 1,
    media: { localAddr: '192.0.2.1:5060' },
  };
  let t = nextTraffic(undefined, sample);
  function update(timestamp: number, received: number, enabled = true) {
    t = nextTraffic(t, { ...sample, timestamp, received, sent: timestamp, rxEnabled: enabled });
    act(() => useExecutionStore.setState({ rtpTraffic: { [key]: t } }));
  }
  update(5000, 0, false);
  update(6000, 0);
  expect(sendMonitorAlert).not.toHaveBeenCalled();
  update(9100, 0);
  update(9800, 0);
  expect(toast.warning).toHaveBeenCalledOnce();
  expect(sendMonitorAlert).toHaveBeenCalledWith({ kind: 'media', runId: 'run', at: 9100 });
  update(10000, 1);
  update(13500, 1);
  expect(toast.warning).toHaveBeenCalledTimes(2);
});

it('does not treat Digest challenge or a manual switch as registration failure or automatic failover', () => {
  renderHook(useOperatorAlerts);
  const leg = {
    role: 'secondary' as const,
    active: true,
    instanceId: '100',
    scenarioId: 's',
    status: 'registered' as const,
    policy: 'dual',
    host: 'dr.invalid',
    port: 5060,
    expires: 180,
    reason: '',
    timestamp: 5000,
    logRunId: 'run',
  };
  act(() => usePhone.setState({ registrars: { '100': { secondary: leg, history: [leg] } } }));
  expect(sendMonitorAlert).not.toHaveBeenCalled();
  const outage = { detected: 4800, switched: 5000, calls: [] };
  act(() => usePhone.setState({ registrars: { '100': { secondary: leg, history: [leg], outage } } }));
  expect(sendMonitorAlert).toHaveBeenCalledWith({ kind: 'failover', runId: 'run', at: 5000 });
});
