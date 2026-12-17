import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTraffic, trafficKey, type TrafficSample } from '@/features/execution/lib/rtp-traffic';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import type { SIPMessageDetail } from '@/features/execution/types/execution';
import { useRunLogStore } from '@/features/logs/store/run-log-store';
import { phoneScenario, usePhone, type Line } from '@/features/phone/phone-session';
import { observeRegistrar, type RegistrarEvent } from '@/features/phone/registrars';
import { useWorkspacePanelStore } from '@/layouts/store/workspace-panel-store';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { ExecutionMonitor } from './execution-monitor';

vi.hoisted(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  });
});
afterAll(() => vi.unstubAllGlobals());

const { actions } = useExecutionStore.getState();
const board = () => within(screen.getByRole('region', { name: 'Call board' }));
const desk = (dn: string) => within(board().getByRole('table')).getByRole('row', { name: new RegExp(`\\b${dn}\\b`) });

function packet(instanceId: string, timestamp: number, sip: SIPMessageDetail) {
  actions.addActionLog({
    timestamp, instanceId, nodeId: '', source: 'sip', level: 'info', message: '',
    sipMessage: { messageType: sip.responseCode ? 'response' : 'request', ...sip },
  });
}

function registration(instanceId: string, dn: string, host: string, responseCode = 200) {
  const common = { from: dn, to: dn, method: 'REGISTER', callId: `reg-${dn}`, cseq: 1 };
  packet(instanceId, 1000, { ...common, direction: 'sent', destinationAddr: host });
  packet(instanceId, 1100, { ...common, direction: 'received', sourceAddr: host, responseCode, registrationExpires: 10 });
}

function line(instanceId: string, phase: Line['phase'], sipCallId = '', peer = ''): Line {
  return { instanceId, phase, sipCallId, peer, error: '' };
}

function traffic(instanceId: string, sipCallId: string, timestamp: number, patch: Partial<TrafficSample> = {}) {
  const key = trafficKey(instanceId, sipCallId);
  useExecutionStore.setState((state) => {
    state.rtpTraffic[key] = nextTraffic(state.rtpTraffic[key], {
      instanceId, sipCallId, timestamp, sent: 0, received: 0, rxActive: true, rxEnabled: true, final: false, ...patch,
    });
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(10000);
  actions.reset();
  useExecutionStore.setState({ status: 'running', activeScenarioId: 'scenario', logRunId: 'run-a' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  actions.reset();
  usePhone.setState({ lines: {}, registrars: {}, profile: undefined });
  useWorkspacePanelStore.setState({ sipFlow: null, isConsoleOpen: false });
  useRunLogStore.setState({ request: null });
});

describe('Call board', () => {
  it('keeps idle, expired and failed registrations discoverable and opens the failing REGISTER, not a similar Call-ID', async () => {
    registration('desk-a', '4000', 'east:5060');
    registration('desk-b', '40001', 'west:5060', 403);
    actions.updateInstanceState({ instanceId: '4002', phase: 'register', previousState: 'running', newState: 'failed', timestamp: 1200 });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    expect(desk('4000')).toHaveTextContent(/Idle.*Registered/);
    expect(desk('40001')).toHaveTextContent(/Registration failed.*403/);
    expect(desk('4002')).toHaveTextContent('Registration failed');
    fireEvent.click(within(desk('40001')).getByRole('button', { name: /Inspect/ }));
    expect(useWorkspacePanelStore.getState().sipFlow).toEqual({ callId: 'reg-40001' });
    await chooseOption(board().getByRole('combobox', { name: 'PBX' }), 'east:5060');
    expect(board().queryByText('40001')).toBeNull();
    expect(board().getByRole('button', { name: 'Registered 1/1' })).toBeVisible();
    expect(board().getByRole('button', { name: 'Issues 0' })).toBeVisible();
    act(() => vi.advanceTimersByTime(2000));
    expect(desk('4000')).toHaveTextContent('Registration expired');
    await chooseOption(board().getByRole('combobox', { name: 'Status' }), 'Registered');
    expect(board().getByText(/No matching/)).toBeVisible();
    fireEvent.click(board().getByRole('button', { name: 'Clear filters' }));
    expect(desk('40001')).toBeVisible();
  });

  it('joins the correct call leg, keeps time through a re-INVITE, and stops at BYE without leaking prior media', () => {
    const invite = { method: 'INVITE', from: '100', to: '200', callId: 'dialog-1', cseq: 1, routeKind: 'pbx' } as const;
    packet('alice', 1100, { ...invite, direction: 'sent', destinationAddr: 'west:5060' });
    packet('alice', 2000, { ...invite, direction: 'received', responseCode: 200 });
    packet('alice', 2100, { ...invite, method: 'ACK', direction: 'sent' });
    packet('alice', 8100, { ...invite, direction: 'sent', inDialog: true, cseq: 2 });
    packet('alice', 8200, { ...invite, direction: 'received', responseCode: 200, cseq: 2 });
    packet('alice', 8500, { ...invite, direction: 'received', callId: 'dialog-10', responseCode: 486 });
    traffic('alice', 'dialog-1', 9000);
    traffic('alice', 'dialog-1', 10000, { sent: 77 });
    useExecutionStore.setState({ rtpByCall: { ':dialog-1': [
      { startedAt: 2200, at: 9500, instanceId: 'alice', received: 20, lost: 1, jitterMs: 4.12, lossPercent: 4.76, mos: 2.33, final: false },
      { startedAt: 2200, at: 9900, instanceId: 'bob', received: 95, lost: 0, jitterMs: 1.26, lossPercent: 0, mos: 4.41, final: false },
    ] } });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    expect(desk('100')).toHaveTextContent(/200.*west:5060.*Connected.*00:08.*TX 77.*RX 0.*2.33.*4.76%.*4.12 ms/);
    expect(desk('100')).not.toHaveTextContent(/4.41|486/);
    expect(desk('100')).toHaveTextContent('No RX');
    fireEvent.click(within(desk('100')).getByRole('button', { name: /Inspect/ }));
    expect(useWorkspacePanelStore.getState().sipFlow).toEqual({ callId: 'dialog-1' });
    fireEvent.click(within(desk('100')).getByRole('button', { name: /Logs/ }));
    expect(useRunLogStore.getState().request).toEqual({ runId: 'run-a', sipCallId: 'dialog-1' });
    act(() => {
      vi.advanceTimersByTime(1000);
      traffic('alice', 'dialog-1', 11000, { sent: 80, received: 30 });
    });
    expect(desk('100')).toHaveTextContent('00:09');
    expect(desk('100')).not.toHaveTextContent('No RX');
    act(() => packet('alice', 11000, { ...invite, method: 'BYE', direction: 'sent' }));
    act(() => vi.advanceTimersByTime(3000));
    expect(desk('100')).toHaveTextContent(/Ended.*00:09/);
    act(() => packet('alice', 14000, { ...invite, direction: 'sent', to: '300', callId: 'new-call' }));
    expect(desk('100')).toHaveTextContent(/300.*Dialing/);
    expect(desk('100')).not.toHaveTextContent(/00:09|2.33|TX 80/);
  });

  it('separates a live DR route from the original call, a disabled receiver from a fault, and the next run from old phone state', () => {
    useExecutionStore.setState({ activeScenarioId: phoneScenario });
    const primary: RegistrarEvent = { instanceId: '4100', scenarioId: phoneScenario, logRunId: 'run-a', role: 'primary', host: 'east', port: 5060, status: 'failed', policy: 'dual', active: false, expires: 0, timestamp: 9000, reason: 'timeout' };
    const secondary: RegistrarEvent = { ...primary, role: 'secondary', host: 'west', active: true, status: 'registered', expires: 60 };
    usePhone.setState({
      lines: { '4100': line('4100', 'held', 'live', '5000'), '4101': line('4101', 'ready') },
      registrars: observeRegistrar(observeRegistrar({}, primary, {}), secondary, {}),
    });
    packet('4100', 1200, { from: '5000', to: '4100', callId: 'live', method: 'INVITE', direction: 'received', routeKind: 'pbx', sourceAddr: 'east:5060' });
    traffic('4100', 'live', 3000, { rxActive: false, sent: 103 });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    expect(desk('4100')).toHaveTextContent(/5000.*DR.*west:5060.*east:5060.*On hold.*Registered/);
    expect(desk('4100')).toHaveTextContent('RX —');
    expect(desk('4100')).not.toHaveTextContent('No RX');
    expect(desk('4101')).toHaveTextContent('Idle');
    fireEvent.change(board().getByRole('searchbox'), { target: { value: '5000' } });
    expect(board().queryByText('4101')).toBeNull();
    fireEvent.change(board().getByRole('searchbox'), { target: { value: '' } });
    act(() => useExecutionStore.setState({ status: 'idle', activeScenarioId: null }));
    expect(desk('4100')).toHaveTextContent('Ended');
    expect(desk('4100')).not.toHaveTextContent(/On hold|west:5060/);
    act(() => {
      actions.reset();
      actions.syncEngineRunningState(true, 'next');
    });
    expect(board().queryByText('4100')).toBeNull();
    expect(board().queryByText('4101')).toBeNull();
  });

  it('isolates impaired RTP legs without treating a disabled receiver or a failed REGISTER as media loss', () => {
    registration('desk', '4200', 'west:5060', 403);
    for (const id of ['4201', '4202']) {
      packet(id, 1000, { method: 'INVITE', direction: 'sent', from: id, to: '6000', callId: `call-${id}` });
      traffic(id, `call-${id}`, 2000, { rxEnabled: id === '4201' });
      traffic(id, `call-${id}`, 4000, { rxEnabled: id === '4201', sent: 80 });
    }
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    fireEvent.click(board().getByRole('button', { name: 'RTP issues 1' }));
    expect(desk('4201')).toHaveTextContent('No RX');
    expect(board().queryByText('4200')).toBeNull();
    expect(board().queryByText('4202')).toBeNull();
    act(() => traffic('4201', 'call-4201', 5000, { sent: 120, received: 30 }));
    expect(board().getByText(/No matching/)).toBeVisible();
    fireEvent.click(board().getByRole('button', { name: 'Clear filters' }));
    expect(desk('4202')).toHaveTextContent('RX —');
  });

  it('opens logs for an unretained phone dialog instead of a retained call from the same DN', () => {
    useExecutionStore.setState({ activeScenarioId: phoneScenario });
    usePhone.setState({ lines: {
      '4321': line('4321', 'connected', 'current', 'sip:200:secret@example.test'),
    } });
    packet('4321', 1000, { method: 'INVITE', direction: 'sent', from: '4321', to: '300', callId: 'previous' });
    traffic('4321', 'previous', 3000, { sent: 123, received: 110, final: true });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    expect(desk('4321')).not.toHaveTextContent(/secret|300|TX 123/);
    fireEvent.click(within(desk('4321')).getByRole('button', { name: /Inspect/ }));
    expect(useWorkspacePanelStore.getState().sipFlow).toBeNull();
    expect(useRunLogStore.getState().request).toEqual({ runId: 'run-a', sipCallId: 'current' });
    act(() => packet('4321', 9000, { method: 'INFO', direction: 'sent', callId: 'current', inDialog: true }));
    fireEvent.click(within(desk('4321')).getByRole('button', { name: /Inspect/ }));
    expect(useWorkspacePanelStore.getState().sipFlow).toEqual({ callId: 'current' });
  });

  it('recognizes authenticated retries, a successful cancellation and a late answer that beats CANCEL', () => {
    const invite = { method: 'INVITE', from: '9001', to: '9002', callId: 'retry', cseq: 1, direction: 'sent' } as const;
    packet('caller', 1000, invite);
    packet('caller', 1100, { ...invite, direction: 'received', responseCode: 407 });
    packet('caller', 1200, { ...invite, cseq: 2 });
    packet('caller', 1300, { ...invite, cseq: 2, method: 'CANCEL' });
    packet('caller', 1400, { ...invite, cseq: 2, direction: 'received', responseCode: 487 });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    expect(desk('9001')).toHaveTextContent('Cancelled');
    expect(board().queryByRole('region', { name: 'Issues' })).toBeNull();
    const next = { ...invite, callId: 'race' };
    act(() => {
      packet('caller', 2000, next);
      packet('caller', 2200, { ...next, method: 'CANCEL' });
      packet('caller', 3000, { ...next, direction: 'received', responseCode: 200 });
    });
    expect(desk('9001')).toHaveTextContent('Answered');
    act(() => packet('caller', 3200, { ...next, method: 'ACK' }));
    expect(desk('9001')).toHaveTextContent(/Connected.*00:07/);
  });

  it('keeps a failed pool member searchable beyond the first page without marking every DN failed', () => {
    for (let index = 0; index < 30; index++) {
      const dn = String(index + 7000);
      packet('pool', 5000 + index, {
        method: 'REGISTER', direction: 'received', from: dn, to: dn, pool: true,
        responseCode: index === 29 ? 403 : 200, sourceAddr: 'lab:5060', callId: `pool-${dn}`,
      });
    }
    actions.updateInstanceState({ instanceId: 'pool', phase: 'register', previousState: 'running', newState: 'failed', timestamp: 5100 });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    expect(desk('7000')).toHaveTextContent('Registered');
    expect(board().getByRole('button', { name: 'Issues 1' })).toBeVisible();
    fireEvent.click(board().getByRole('button', { name: 'Next lines' }));
    expect(desk('7029')).toHaveTextContent('Registration failed');
    fireEvent.change(board().getByRole('searchbox'), { target: { value: 'POOL-7029' } });
    expect(desk('7029')).toBeVisible();
    expect(board().queryByRole('button', { name: 'Next lines' })).toBeNull();
    fireEvent.click(within(board().getByRole('region', { name: 'Issues' })).getByRole('button', { name: /REGISTER 403/ }));
    expect(useWorkspacePanelStore.getState().sipFlow).toEqual({ callId: 'pool-7029' });
  });

  it('uses the current registrar pair when its host names differ from wire IPs and ignores previous-run events', async () => {
    const primary: RegistrarEvent = { instanceId: '5101', scenarioId: 'scenario', logRunId: 'run-a', role: 'primary', host: 'east', port: 5060, status: 'failed', policy: 'standby', active: false, expires: 0, timestamp: 8000, reason: 'timeout' };
    const secondary: RegistrarEvent = { ...primary, role: 'secondary', host: 'west', status: 'standby' };
    const current = observeRegistrar(observeRegistrar({}, primary, {}), secondary, {});
    usePhone.setState({ registrars: observeRegistrar(current, { ...primary, instanceId: '5102', logRunId: 'previous' }, {}) });
    registration('5101', '5101', '192.0.2.5:5060');
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    expect(desk('5101')).toHaveTextContent('Registration failed');
    expect(desk('5101')).not.toHaveTextContent(/Idle|Registered/);
    expect(board().queryByText('5102')).toBeNull();
    act(() => usePhone.setState({ registrars: observeRegistrar(current, { ...secondary, status: 'registered', active: true, timestamp: 9000 }, {}) }));
    expect(desk('5101')).toHaveTextContent(/Outbound DR.*Idle.*Registered/);
    await chooseOption(board().getByRole('combobox', { name: 'PBX' }), 'east:5060');
    await chooseOption(board().getByRole('combobox', { name: 'Status' }), 'Registration failed');
    expect(desk('5101')).toHaveTextContent(/Outbound DR.*Registered/);
    expect(board().getByRole('region', { name: 'Issues' })).toHaveTextContent('east:5060');
  });

  it('keeps a line failure separate from a held call and resets filters when the same scenario runs again', () => {
    useExecutionStore.setState({ activeScenarioId: phoneScenario });
    usePhone.setState({ lines: { '6200': { ...line('6200', 'error'), error: 'password=hidden' } } });
    render(<ExecutionMonitor />, { wrapper: I18nProvider });
    expect(board().getByRole('region', { name: 'Issues' })).toHaveTextContent('Line error');
    expect(desk('6200')).not.toHaveTextContent(/hidden|Call failed/);
    fireEvent.change(board().getByRole('searchbox'), { target: { value: '6200' } });
    act(() => {
      useExecutionStore.setState({ logRunId: 'run-b' });
      usePhone.setState({ lines: { '6123': line('6123', 'held', 'held', '5100') } });
    });
    expect(desk('6123')).toHaveTextContent('On hold');
    expect(board().queryByText('6200')).toBeNull();
  });
});
