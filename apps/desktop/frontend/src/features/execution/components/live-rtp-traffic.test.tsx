import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { nextTraffic, trafficKey, type TrafficSample } from '../lib/rtp-traffic';
import { useExecutionStore } from '../store/execution-store';
import { ExecutionTimeline } from './execution-timeline';

const base = { instanceId: 'alice', sipCallId: 'wire', received: 0, sent: 0, final: false, rxEnabled: true, rxActive: true };
function sample(timestamp: number, patch: Partial<TrafficSample> = {}) {
  const data = { ...base, timestamp, ...patch };
  const key = trafficKey(data.instanceId, data.sipCallId);
  act(() => useExecutionStore.setState(state => {
    state.rtpTraffic[key] = nextTraffic(state.rtpTraffic[key], data);
  }));
}
function show() {
  useExecutionStore.setState({ status: 'running', rtpTraffic: {}, callMessages: [{
    id: '1', instanceId: 'alice', instanceLabel: '4000', nodeId: 'dial', timestamp: 1, level: 'info', source: 'sip', message: 'INVITE',
    sipMessage: { direction: 'sent', method: 'INVITE', callId: 'wire', from: '4000', to: '5000' },
  }] });
  render(<ExecutionTimeline />, { wrapper: I18nProvider });
}
afterEach(() => useExecutionStore.getState().actions.reset());

it('identifies the silent leg, clears on recovery, then detects a stopped receive stream despite continued TX', () => {
  show();
  sample(100, { sipCallId: 'other', received: 987 });
  sample(100, { instanceId: 'other', received: 986 });
  expect(screen.queryByRole('region', { name: 'RTP packets' })).toBeNull();
  sample(100);
  sample(1099, { sent: 48 });
  expect(screen.queryByRole('alert')).toBeNull();
  sample(1100, { sent: 49 });
  expect(screen.getByRole('alert')).toHaveTextContent(/4000.*TX 49.*RX 0.*No RX.*1.0/);
  sample(1600, { sent: 74, received: 15 });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Two-way')).toBeVisible();
  sample(2600, { sent: 124, received: 15 });
  expect(screen.getByRole('alert')).toHaveTextContent(/RX 15.*RX stopped/);
  sample(3100, { sent: 149, received: 15 });
  sample(3600, { sent: 174, received: 40 });
  expect(screen.getByText('Two-way')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  sample(3700, { sent: 179, received: 45, final: true });
  expect(screen.getByRole('region', { name: 'RTP packets' })).toHaveTextContent(/179.*45.*Ended.*Longest RX gap 1.5 s/);
});

it('preserves a zero-RX finding after a short measured call, but not for an unmonitored one', () => {
  show();
  sample(100, { rxActive: false });
  sample(600);
  sample(1100, { final: true, rxActive: false });
  expect(screen.getByRole('region', { name: 'RTP packets' })).toHaveTextContent(/RX 0.*Ended.*No RX/);
  act(() => useExecutionStore.setState({ rtpTraffic: {} }));
  sample(100, { rxActive: false });
  sample(1100, { final: true, rxActive: false });
  expect(screen.getByRole('region', { name: 'RTP packets' })).toHaveTextContent(/RX —.*Ended.*RX unmonitored/);
});

it('keeps the counters visible beyond one minute without raising a disabled RX warning', () => {
  show();
  sample(100, { warnRtp: false, received: 10 });
  sample(64100, { warnRtp: false, sent: 3200, received: 10 });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('region', { name: 'RTP packets' })).toHaveTextContent(/TX 3200.*RX 10.*RX stopped/);
  sample(64600, { warnRtp: false, sent: 3225, received: 35 });
  expect(screen.getByText('Two-way')).toBeVisible();
});

it('does not diagnose a disabled or unobserved receiver as broken and gives resume a new window', () => {
  show();
  sample(100);
  sample(2000, { rxEnabled: false });
  expect(screen.getByText('RX disabled by SDP')).toBeVisible();
  sample(4000, { rxActive: false });
  expect(screen.getByText('RX unmonitored')).toBeVisible();
  sample(5000);
  expect(screen.queryByRole('alert')).toBeNull();
  sample(5500, { received: 25 });
  expect(screen.getByText('RX only')).toBeVisible();
  act(() => useExecutionStore.setState({ status: 'idle' }));
  expect(screen.getByText('Ended')).toBeVisible();
});
