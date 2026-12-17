import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as Runtime from '@wailsio/runtime';
import { EXECUTION_EVENTS } from '@/features/execution/types/execution';
import { POOL_LOAD_EVENT, type PoolLoadSample } from '@/features/execution/components/pool-load-monitor';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { logApi } from '@/features/logs/api';
import { Run, RunDetail } from '../../../bindings/teleflow/internal/app/runlog/models';
import { Outcome } from '../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { useRunLogStore } from '@/features/logs/store/run-log-store';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { LiveDesk } from './live-desk';
import { useDeskSession } from './session';

const transport = vi.hoisted(() => ({
  events: new Map<string, (event: { data: unknown }) => void>(),
  stop: vi.fn<(id: string) => Promise<void>>().mockResolvedValue(undefined),
  control: vi.fn<(id: string, pool: string, command: string, value: number) => Promise<void>>(),
}));

vi.mock('@wailsio/runtime', async (original) => ({
  ...(await original<typeof Runtime>()),
  Events: {
    On(name: string, receive: (event: { data: unknown }) => void) {
      transport.events.set(name, receive);
      return () => transport.events.delete(name);
    },
  },
}));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  StopMonitoredTest: transport.stop,
  ControlPool: transport.control,
}));

afterEach(() => {
  useDeskSession.setState({ run: undefined });
  useRunLogStore.setState({ request: null, comparison: null });
  useExecutionStore.setState(useExecutionStore.getInitialState(), true);
  transport.control.mockReset();
  vi.restoreAllMocks();
  transport.events.clear();
});

it('retains a pre-start REGISTER reply across desk navigation and uses the correct IDs for logs and stop', async () => {
  const run = {
    name: 'Call test',
    scenarioId: 'desk-monitor-42',
    runId: 'monitor-42',
    registrationOnly: true,
    groups: [{ id: 'source', startDn: '2001', endDn: '2002' }],
  };
  useDeskSession.setState({ run });
  const view = (
    <I18nProvider>
      <LiveDesk {...run} pending onBack={vi.fn()} />
    </I18nProvider>
  );
  const first = render(view);
  const base = { runId: run.runId, logRunId: 'archive-42', instanceId: 'source', source: 'sip', message: '', level: 'info' };
  const sip = { method: 'REGISTER', callId: 'register-2001', cseq: 1, from: '2001', to: '2001', pool: true };
  const emit = (data: unknown) =>
    act(() => {
      transport.events.get(EXECUTION_EVENTS.ACTION_LOG)?.({ data });
    });
  emit({ ...base, timestamp: 100, sequence: 1, sipMessage: { ...sip, messageType: 'request', direction: 'sent' } });
  first.unmount();
  emit({
    ...base,
    timestamp: 200,
    sequence: 2,
    sipMessage: { ...sip, messageType: 'response', direction: 'received', responseCode: 200 },
  });
  render(view);
  expect(screen.getByRole('progressbar', { name: 'REGISTER · 2001–2002' })).toHaveAttribute('aria-valuenow', '1');
  expect(screen.queryByText('INVITE TX')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /DN status/ }));
  expect(screen.getByRole('button', { name: /DN 2001.*Registered/ })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'List' }));
  const status = screen.getByRole('combobox', { name: 'Status' });
  await chooseOption(status, 'Registered');
  expect(screen.queryByRole('cell', { name: '2002' })).toBeNull();
  await chooseOption(status, 'All statuses');
  expect(screen.getByRole('cell', { name: '2002' })).toBeVisible();
  const register = screen.getByRole('button', { name: 'REGISTER · 2001' });
  expect(register).toHaveTextContent(/Registered.*200/);
  fireEvent.click(register);
  expect(screen.getByRole('searchbox', { name: 'Filter by Call-ID' })).toHaveValue('register-2001');
  fireEvent.click(screen.getByRole('button', { name: 'Open in run logs' }));
  expect(useRunLogStore.getState().request).toEqual({ runId: 'archive-42', sipCallId: 'register-2001' });
  fireEvent.click(screen.getByRole('button', { name: /Stop/ }));
  expect(transport.stop).toHaveBeenCalledWith('monitor-42');
});

function emit(name: string, data: unknown) {
  act(() => transport.events.get(name)?.({ data }));
}

function publish(runId: string, poolId: string, overrides: Partial<PoolLoadSample> = {}) {
  const sample: PoolLoadSample = {
    poolId, targetCps: 2, targetConcurrency: 2, cps: 0, started: 0, failed: 0, active: 0,
    peakActive: 0, elapsedMs: 1000, notStarted: 5, planned: 5, paused: true, final: false,
    ...overrides,
  };
  emit(POOL_LOAD_EVENT, { runId, sample });
}

it('waits for registration, starts only waiting UAC groups and retries only the rejected start', async () => {
  const runId = 'multi-start';
  const scenarioId = `desk-${runId}`;
  const groups = [
    { id: 'a', role: 'uac' as const, manual: true, startDn: '100', endDn: '100' },
    { id: 'b', role: 'uac' as const, manual: true, startDn: '200', endDn: '200' },
    { id: 'c', role: 'uac' as const, manual: false, startDn: '300', endDn: '300' },
    { id: 'd', role: 'uas' as const, manual: true, startDn: '400', endDn: '400' },
    { id: 'e', role: 'uac' as const, manual: true, startDn: '500', endDn: '500' },
  ];
  transport.control.mockResolvedValue(undefined).mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('rate limited · password=private'));
  render(
    <I18nProvider>
      <LiveDesk name="Multi" runId={runId} scenarioId={scenarioId} groups={groups} pending onBack={vi.fn()} />
    </I18nProvider>,
  );
  const bulk = () => screen.getByRole('button', { name: /Start ready UACs/ });
  expect(bulk()).toBeDisabled();
  publish(runId, 'a');
  publish(runId, 'b');
  publish(runId, 'c', { started: 1 });
  publish(runId, 'd', { notStarted: 0 });
  publish(runId, 'e', { draining: true });
  emit(EXECUTION_EVENTS.STARTED, { runId: 'other', scenarioId });
  await waitFor(() => expect(screen.getByRole('region', { name: /UAC totals/ })).toHaveTextContent(/Started\s*1/));
  expect(bulk()).toBeDisabled();
  emit(EXECUTION_EVENTS.STARTED, { runId, scenarioId });
  await waitFor(() => expect(bulk()).toBeEnabled());
  fireEvent.click(bulk());
  await screen.findByText(/rate limited/);
  expect(screen.queryByText(/private/)).toBeNull();
  expect(transport.control.mock.calls).toEqual([[runId, 'a', 'resume', 0], [runId, 'b', 'resume', 0]]);
  fireEvent.click(bulk());
  await waitFor(() => expect(transport.control.mock.calls.slice(2)).toEqual([[runId, 'b', 'resume', 0]]));
  expect(screen.queryByText(/rate limited/)).toBeNull();
  const receiver = screen.getByRole('region', { name: /UAS 400/ });
  fireEvent.click(within(receiver).getByRole('button', { name: 'Start' }));
  await waitFor(() => expect(transport.control).toHaveBeenLastCalledWith(runId, 'd', 'resume', 0));
});

it('keeps the independent start error visible and leaves that group available to retry', async () => {
  const runId = 'independent-start';
  const scenarioId = `desk-${runId}`;
  const groups = [{ id: 'solo', role: 'uac' as const, startDn: '110', endDn: '120', manual: true }];
  const start = Promise.withResolvers<void>();
  transport.control.mockReturnValueOnce(start.promise);
  render(
    <I18nProvider>
      <LiveDesk name="Single" scenarioId={scenarioId} runId={runId} groups={groups} pending onBack={vi.fn()} />
    </I18nProvider>,
  );
  emit(EXECUTION_EVENTS.STARTED, { runId, scenarioId });
  publish(runId, 'solo');
  const caller = within(screen.getByRole('region', { name: /UAC 110/ }));
  fireEvent.click(await caller.findByRole('button', { name: 'Start' }));
  await waitFor(() => expect(transport.control).toHaveBeenCalledWith(runId, 'solo', 'resume', 0));
  expect(screen.queryByRole('button', { name: /Start ready UACs/ })).toBeNull();
  await act(async () => start.reject(new Error('Unavailable · token=private')));
  expect(await caller.findByRole('alert')).toHaveTextContent(/Unavailable/);
  expect(screen.queryByText(/private/)).toBeNull();
  expect(caller.getByRole('button', { name: 'Start' })).toBeEnabled();
});

it('keeps direction-specific activity totals and opens the failed group’s last SIP call', async () => {
  const runId = 'multi-load';
  const scenarioId = `desk-${runId}`;
  const groups = [
    { id: 'one', role: 'uac' as const, startDn: '101', endDn: '101', destination: '900' },
    { id: 'two', role: 'uac' as const, startDn: '202', endDn: '202' },
    { id: 'listen', role: 'uas' as const, startDn: '900', endDn: '901' },
  ];
  render(
    <I18nProvider>
      <LiveDesk name="Multi" runId={runId} scenarioId={scenarioId} groups={groups} pending onBack={vi.fn()} />
    </I18nProvider>,
  );
  emit(EXECUTION_EVENTS.STARTED, { runId, scenarioId });
  const measured = { loadMeasured: true, paused: false, active: 1, connected: 1, answered: 2 };
  publish(runId, 'one', { ...measured, started: 3, invites: 3, failed: 1, lastFailedCallId: 'outbound-1' });
  publish(runId, 'two', { ...measured, started: 4, invites: 4, timedOut: 2 });
  publish(runId, 'listen', { paused: false, started: 8, active: 0, succeeded: 7, failed: 1 });
  emit(EXECUTION_EVENTS.ACTION_LOG, {
    runId, instanceId: 'one', timestamp: 1000, level: 'info', source: 'sip', message: 'Busy Here',
    sipMessage: { method: 'INVITE', direction: 'received', responseCode: 486, callId: 'outbound-1', from: '101', to: '900' },
  });
  const outgoing = await screen.findByRole('region', { name: /UAC totals/ });
  await waitFor(() => expect(outgoing).toHaveTextContent(/Started\s*7\s*\/\s*10/));
  expect(outgoing).toHaveTextContent(/Active\s*2\s*\/\s*4/);
  expect(outgoing).toHaveTextContent(/Failed.*3/);
  expect(screen.getByRole('region', { name: /UAS 900/ })).toHaveTextContent(/Accepted\s*8/);
  expect(screen.getByRole('button', { name: /INVITE TX/ })).toHaveTextContent('7');
  const failedGroup = screen.getByRole('region', { name: /UAC 101/ });
  expect(failedGroup).toHaveTextContent(/101.*→ 900/);
  fireEvent.click(within(failedGroup).getByRole('button', { name: 'SIP · outbound-1' }));
  expect(screen.getByRole('searchbox', { name: 'Filter by Call-ID' })).toHaveValue('outbound-1');
});

it('distinguishes normal digest negotiation from a terminal challenge and permits returning to setup', async () => {
  const runId = 'register-denied';
  const groups = [{ id: 'source', role: 'uac' as const, startDn: '001', endDn: '002', manual: true }];
  const back = vi.fn();
  const desk = (startError?: string) => (
    <I18nProvider>
      <LiveDesk name="Register" scenarioId={`desk-${runId}`} runId={runId} groups={groups} pending={!startError}
        startError={startError} onBack={back} />
    </I18nProvider>
  );
  const page = render(desk());
  const send = (dn: string, cseq: number, code?: number) => emit(EXECUTION_EVENTS.ACTION_LOG, {
    runId, instanceId: 'source', timestamp: 100 * cseq + (code ? 1 : 0), level: 'info', source: 'sip', message: '',
    sipMessage: {
      method: 'REGISTER', callId: `reg-${dn}`, to: dn, from: dn, cseq,
      messageType: code ? 'response' : 'request', direction: code ? 'received' : 'sent', responseCode: code,
    },
  });
  for (const dn of ['001', '002']) {
    send(dn, 1);
    send(dn, 1, 401);
    send(dn, 2);
    send(dn, 2, dn === '001' ? 200 : 407);
  }
  await waitFor(() => expect(screen.getByRole('progressbar', { name: 'REGISTER · 001–002' })).toHaveAttribute('aria-valuenow', '1'));
  expect(screen.queryByRole('alert')).toBeNull();
  emit(EXECUTION_EVENTS.INSTANCE_STATE, { runId, instanceId: 'source', phase: 'register', newState: 'failed', timestamp: 220 });
  page.rerender(desk('instance source register failed: register failed for DN 002: 407 · password=private'));
  expect(screen.getByRole('alert')).toHaveTextContent(/002.*407/);
  expect(screen.getByRole('alert')).toHaveTextContent(/auth/i);
  expect(screen.queryByText(/private/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Start ready UACs/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Issues/ }));
  fireEvent.click(screen.getByRole('button', { name: 'SIP · reg-002' }));
  expect(screen.getByRole('searchbox', { name: 'Filter by Call-ID' })).toHaveValue('reg-002');
  fireEvent.click(screen.getByRole('button', { name: 'Back to setup' }));
  expect(back).toHaveBeenCalledOnce();
});

it('keeps a paired UAS passive, showing only its observed incoming calls without blocking the UAC', async () => {
  const runId = 'paired';
  const scenarioId = `desk-${runId}`;
  const groups = [
    { id: 'one', role: 'uac' as const, startDn: '100', endDn: '101', manual: true },
    { id: 'peer', role: 'uas' as const, startDn: '300', endDn: '301', managedReceiver: true },
  ];
  render(
    <I18nProvider>
      <LiveDesk name="Paired" scenarioId={scenarioId} runId={runId} groups={groups} pending onBack={vi.fn()} />
    </I18nProvider>,
  );
  emit(EXECUTION_EVENTS.STARTED, { runId, scenarioId });
  publish(runId, 'one');
  for (const instanceId of ['one', 'peer']) {
    emit(EXECUTION_EVENTS.ACTION_LOG, {
      instanceId, runId, timestamp: 100, level: 'info', source: 'sip', message: '',
      sipMessage: { method: 'INVITE', direction: instanceId === 'one' ? 'sent' : 'received', callId: 'same', from: '100', to: '300' },
    });
  }
  await waitFor(() => expect(screen.getByRole('button', { name: /Start ready UACs/ })).toBeEnabled());
  const receiver = screen.getByRole('region', { name: /UAS 300/ });
  expect(receiver).toHaveTextContent(/INVITE RX\s*1/);
  expect(within(receiver).queryByRole('button', { name: /Pause|Start|Drain/ })).toBeNull();
});

it('uses the archive instead of a retained call from another group with the same ID', async () => {
  const runId = 'archived';
  const scenarioId = `desk-${runId}`;
  const groups = [{ id: 'out', role: 'uac' as const, startDn: '100', endDn: '100' }];
  render(
    <I18nProvider>
      <LiveDesk name="Load" runId={runId} scenarioId={scenarioId} groups={groups} pending onBack={vi.fn()} />
    </I18nProvider>,
  );
  emit(EXECUTION_EVENTS.STARTED, { runId, scenarioId, logRunId: 'saved' });
  publish(runId, 'out', { paused: false, started: 3, failed: 1, lastFailedCallId: 'shared-id' });
  emit(EXECUTION_EVENTS.ACTION_LOG, {
    runId, instanceId: 'other-pool', timestamp: 100, level: 'info', source: 'sip', message: '',
    sipMessage: { method: 'INVITE', direction: 'received', callId: 'shared-id', from: '100', to: '300' },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'SIP · shared-id' }));
  expect(useRunLogStore.getState().request).toEqual({ runId: 'saved', sipCallId: 'shared-id' });
});

it('shows parallel step counts for the matching desk only, without counting failed steps twice', async () => {
  const runId = 'steps';
  const scenarioId = `desk-${runId}`;
  const groups = [{
    id: 'source', role: 'uac' as const, startDn: '100', endDn: '110', steps: [{ id: 'step-a', label: 'Dial' }],
  }];
  render(
    <I18nProvider>
      <LiveDesk name="Steps" scenarioId={scenarioId} runId={runId} groups={groups} pending onBack={vi.fn()} />
    </I18nProvider>,
  );
  emit(EXECUTION_EVENTS.STARTED, { scenarioId, runId });
  act(() => {
    useExecutionStore.setState({
      activeScenarioId: scenarioId,
      nodeProgress: { 'step-a': { active: 2, processed: 7, failed: 1 } },
    });
    useExecutionStore.setState({
      activeScenarioId: 'another-run',
      nodeProgress: { 'step-a': { active: 9, processed: 10, failed: 0 } },
    });
  });
  const steps = await screen.findByRole('list', { name: /Step progress/ });
  await waitFor(() => expect(steps).toHaveTextContent(/Dial.*Processed\s*7/));
  expect(steps).toHaveTextContent(/Active\s*2/);
  expect(steps).toHaveTextContent(/Failed\s*1/);
});

it('compares archived runs with matching names, not the last unrelated run or a transient desk ID', async () => {
  vi.spyOn(logApi, 'getRun').mockResolvedValue(new RunDetail({
    id: 'archive-current', scenarioName: 'PBX load', scenarioId: 'desk-current', startedAt: 300,
  }));
  vi.spyOn(logApi, 'listRuns').mockResolvedValue({ runs: [
    new Run({ id: 'other', scenarioName: 'Registration', startedAt: 200, outcome: 'completed' }),
    new Run({ id: 'archive-before', scenarioName: 'PBX load', scenarioId: 'desk-before', startedAt: 100, outcome: 'failed' }),
  ] });
  render(
    <I18nProvider>
      <LiveDesk name="PBX load" scenarioId="desk-current" runId="current" groups={[]} pending={false}
        outcome={new Outcome({ logRunId: 'archive-current' })} onBack={vi.fn()} />
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Compare with previous/ }));
  await waitFor(() => expect(useRunLogStore.getState().comparison).toMatchObject({
    baseRunId: 'archive-before', otherRunId: 'archive-current', loading: false, error: '',
  }));
});
