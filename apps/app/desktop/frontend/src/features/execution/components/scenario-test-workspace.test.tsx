import type { ComponentProps } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as WailsRuntime from '@wailsio/runtime';
import { formatMessage, getTranslations } from '@/lib/i18n/messages';
import { I18nProvider } from '@/lib/i18n/provider';
import { useRunLogStore } from '@/features/logs/store/run-log-store';
import { pinRegisterProfile } from '@/features/register-profiles/overlay-store';
import type { RegisterProfile, RegisterProfileErrorKey } from '@/features/register-profiles/types';
import { useScenarioStore } from '@/features/scenario/store/scenario-store';
import { useAppSettingsStore } from '@/features/settings/store/app-settings-store';
import { useTestSchedule } from '../hooks/use-test-schedule';
import { GlobalScheduleBar } from './scenario-test-schedule';
import { useExecutionStore } from '../store/execution-store';
import { Outcome, Page } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { ScenarioTestWorkspace } from './scenario-test-workspace';

const api = vi.hoisted(() => ({
  scheduled: vi.fn<(id: string, checks: string[], gate: string, runId: string, digest: string, approval: unknown) => Promise<Outcome>>(),
  listRegisterProfiles: vi.fn(),
  busy: vi.fn<() => Promise<boolean>>(),
  alert: vi.fn(),
  navigate: vi.fn(),
  persist: vi.fn(),
}));

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  IsRunning: api.busy, RunScheduledScenarioTest: api.scheduled,
}));
vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  GetWorkspaces: async () => ({ activeId: 'default', workspaces: [{ id: 'default', name: 'Default', production: false }] }),
  ListRegisterProfiles: api.listRegisterProfiles,
}));
vi.mock('@/features/register-profiles/components/profile-chip', () => ({
  ProfileChip: ({ scenarioId }: { scenarioId?: string }) => <button type="button">REGISTER profile for {scenarioId}</button>,
}));
vi.mock('@/features/alerts/monitor-alerts', () => ({ sendMonitorAlert: api.alert }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => api.navigate, useLocation: () => ({ pathname: '/flow/lab' }) }));
vi.mock('@/features/scenario/hooks/use-persist-flow-session', () => ({ usePersistFlowSession: () => api.persist }));
vi.mock('../hooks/use-built-in-checks', () => ({ useBuiltInChecks: () => new Map([['lab', 'INVITE=200']]) }));
vi.mock('@wailsio/runtime', async (original) => ({ ...await original<typeof WailsRuntime>(), Events: { On: () => () => {} } }));
beforeEach(() => useRunLogStore.setState({ request: null, revision: 0 }));

it('runs both cancellation checks instead of expecting the unanswered INVITE to return 200', async () => {
  const onRun = vi.fn().mockResolvedValue(undefined);
  render(<I18nProvider><ScenarioTestWorkspace open scenarioId="imported" scenarioName="Cancelled call" loadProfile={[]} engineRunning={false} canStop={false}
    defaultExpectations={'CANCEL=200\nINVITE=487'} listRuns={async () => ({ runs: [], nextBefore: 0, pinnedBaseline: null })}
    onRun={onRun} onStop={async () => {}} onExport={async () => ''} onExportBundle={async () => ''} onBack={() => {}} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
  await vi.waitFor(() => expect(onRun).toHaveBeenCalledWith(['CANCEL=200', 'INVITE=487'], '', expect.any(String)));
  await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Run test' })).toBeEnabled());
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('offers the REGISTER profile of the scenario beside Run test only when the scenario registers with one', () => {
  const workspace = (usesRegisterProfile: boolean) => (
    <I18nProvider><ScenarioTestWorkspace open scenarioId="lab" scenarioName="Lab" loadProfile={[]} engineRunning={false} canStop={false}
      usesRegisterProfile={usesRegisterProfile} listRuns={async () => ({ runs: [], nextBefore: 0, pinnedBaseline: null })}
      onRun={async () => undefined} onStop={async () => {}} onExport={async () => ''} onExportBundle={async () => ''} onBack={() => {}} /></I18nProvider>
  );
  const { rerender } = render(workspace(true));

  const chip = screen.getByRole('button', { name: 'REGISTER profile for lab' });
  expect(chip.parentElement).toContainElement(screen.getByRole('button', { name: 'Run test' }));

  rerender(workspace(false));

  expect(screen.getByRole('button', { name: 'Run test' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /REGISTER profile/ })).not.toBeInTheDocument();
});

it('opens stored run logs from the result header and each failure, protocol, and response Call-ID', async () => {
  const outcome = Outcome.createFrom({
    logRunId: 'saved-log', testRunId: 9, historyError: '',
    result: {
      execution: 'completed', passed: false,
      metrics: { sipMessages: 4, sipProblems: 1 },
      checks: [{ method: 'INVITE', code: 200, passed: false, observedCodes: [486] }],
      evidence: { INVITE: [{ callId: 'response-call', code: 486, reason: 'Busy', direction: 'received' }] },
      callChecks: [{ rule: 'CALL TX INVITE -> RX INVITE=200', passed: false, calls: 1, passedCalls: 0,
        failures: [{ callId: 'failure-call', instance: 'Caller', step: 'RX INVITE=200', reason: 'Busy' }] }],
      protocolChecks: [{ callId: 'protocol-call', direction: 'received', message: '486 INVITE', problem: 'Missing Via', count: 1 }],
    },
  });
  render(<I18nProvider><ScenarioTestWorkspace open scenarioId="lab" scenarioName="Lab" loadProfile={[]} engineRunning={false} canStop={false}
    listRuns={async () => ({ runs: [], nextBefore: 0, pinnedBaseline: null })} onRun={async () => outcome} onStop={async () => {}} onExport={async () => ''} onExportBundle={async () => ''} onBack={() => {}} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
  await screen.findByRole('button', { name: 'Open run logs' });
  fireEvent.click(screen.getByRole('button', { name: 'Test results' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Open run logs' }));
  expect(useRunLogStore.getState().request).toEqual({ runId: 'saved-log' });
  for (const callId of ['failure-call', 'protocol-call', 'response-call']) {
    const sample = screen.getByText(callId).closest('li')!;
    fireEvent.click(within(sample).getByRole('button', { name: 'Open in run logs' }));
    expect(useRunLogStore.getState().request).toEqual({ runId: 'saved-log', sipCallId: callId });
  }
});

it('links the unexpected response, not the first request or initial authentication challenge, to its retained trace', async () => {
  const outcome = Outcome.createFrom({
    logRunId: 'log-42',
    result: {
      execution: 'completed', passed: false,
      checks: [{ method: 'INVITE', code: 200, passed: false, observedCodes: [407, 180, 486] }],
      evidence: { INVITE: [
        { direction: 'sent', code: 0, callId: 'first-call' },
        { direction: 'received', code: 407, callId: 'challenge' },
        { direction: 'received', code: 486, callId: 'busy-leg', instance: 'Desk 2' },
      ] },
    },
  });
  const onRun = async () => {
    useExecutionStore.getState().actions.addActionLog({
      timestamp: 100, instanceId: 'desk', nodeId: 'dial', level: 'info', source: 'sip', message: '',
      sipMessage: { callId: 'busy-leg', direction: 'received', messageType: 'response', method: 'INVITE', responseCode: 486 },
    });
    return outcome;
  };
  render(<I18nProvider><ScenarioTestWorkspace open scenarioId="lab" scenarioName="Lab" loadProfile={[]} engineRunning={false} canStop={false}
    listRuns={async () => ({ runs: [], nextBefore: 0, pinnedBaseline: null })} onRun={onRun} onStop={async () => {}} onExport={async () => ''} onExportBundle={async () => ''} onBack={() => {}} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
  const panel = await screen.findByRole('region', { name: 'Failure diagnosis' });
  expect(panel).toHaveTextContent('INVITE 200');
  expect(panel).toHaveTextContent(/486.*busy/i);
  expect(panel).toHaveTextContent(/call waiting/i);
  expect(panel).toHaveTextContent('Desk 2');
  expect(panel).not.toHaveTextContent(/first-call|challenge|realm/);
  fireEvent.click(within(panel).getByRole('button', { name: 'Open in run logs' }));
  expect(useRunLogStore.getState().request).toEqual({ runId: 'log-42', sipCallId: 'busy-leg' });
  fireEvent.click(within(panel).getByRole('button', { name: 'SIP trace' }));
  expect(screen.getByRole('searchbox', { name: 'Filter by Call-ID' })).toHaveValue('busy-leg');
  useExecutionStore.getState().actions.reset();
});

it('explains a DTMF send failure without rendering the digit or the raw error', async () => {
  const outcome = Outcome.createFrom({
    result: { execution: 'failed', passed: false, error: "instance desk-3: send DTMF digit 7 (sip-info): SIP INFO DTMF '7' rejected: authorization=private-value" },
  });
  render(<I18nProvider><ScenarioTestWorkspace open scenarioId="lab" scenarioName="Lab" loadProfile={[]} engineRunning={false} canStop={false}
    listRuns={async () => ({ runs: [], nextBefore: 0, pinnedBaseline: null })} onRun={async () => outcome} onStop={async () => {}} onExport={async () => ''} onExportBundle={async () => ''} onBack={() => {}} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
  await screen.findByRole('button', { name: 'Save HTML report' });
  fireEvent.click(screen.getByRole('button', { name: 'Test results' }));
  const panel = screen.getByRole('region', { name: 'Failure diagnosis' });
  expect(panel).toHaveTextContent('SIP INFO');
  expect(panel).toHaveTextContent('desk-3');
  expect(panel).toHaveTextContent('telephone-event');
  expect(screen.getByRole('region', { name: 'Test results' })).not.toHaveTextContent(/private-value|digit 7|'7'/);
});

it('keeps the history tab when a test fails while the user is comparing previous runs', async () => {
  const { promise, resolve } = Promise.withResolvers<Outcome>();
  render(<I18nProvider><ScenarioTestWorkspace open scenarioId="lab" scenarioName="Lab" loadProfile={[]} engineRunning={false} canStop={false}
    listRuns={async () => ({ runs: [], nextBefore: 0, pinnedBaseline: null })} onRun={() => promise} onStop={async () => {}} onExport={async () => ''} onExportBundle={async () => ''} onBack={() => {}} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
  const history = screen.getByRole('button', { name: 'History' });
  fireEvent.click(history);
  resolve(Outcome.createFrom({ result: { execution: 'completed', passed: false, checks: [{ method: 'INVITE', code: 200, observedCodes: [486], passed: false }] } }));
  await screen.findByRole('button', { name: 'Save HTML report' });
  expect(history).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('region', { name: 'Failure diagnosis' })).not.toBeInTheDocument();
});

it('passes the log run ID to the saved HTML report', async () => {
  const outcome = Outcome.createFrom({ logRunId: 'saved-log', testRunId: 9, historyError: '', result: { execution: 'completed', passed: true, metrics: {}, checks: [] } });
  const onExport = vi.fn(async () => '/tmp/report.html');
  render(<I18nProvider><ScenarioTestWorkspace open scenarioId="lab" scenarioName="Lab" loadProfile={[]} engineRunning={false} canStop={false}
    listRuns={async () => ({ runs: [], nextBefore: 0, pinnedBaseline: null })} onRun={async () => outcome} onStop={async () => {}} onExport={onExport} onExportBundle={async () => ''} onBack={() => {}} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save HTML report' }));
  await vi.waitFor(() => expect(onExport).toHaveBeenCalledWith('Lab', 'saved-log', expect.objectContaining({ passed: true })));
});

it('exports the current test rules and thresholds without placing a call', async () => {
  const onRun = vi.fn();
  const onExportBundle = vi.fn(async () => '/tmp/teleflow-sip-test.json');
  render(<I18nProvider><ScenarioTestWorkspace open scenarioId="lab" scenarioName="Lab" loadProfile={[]} engineRunning={false} canStop={false}
    listRuns={async () => ({ runs: [], nextBefore: 0, pinnedBaseline: null })} onRun={onRun} onStop={async () => {}} onExport={async () => ''} onExportBundle={onExportBundle} onBack={() => {}} /></I18nProvider>);
  const [expectations, gate] = screen.getAllByRole('textbox');
  fireEvent.change(expectations, { target: { value: ' REGISTER=200\n\n CALL TX INVITE -> RX INVITE=200 -> TX ACK ' } });
  fireEvent.change(gate, { target: { value: ' asr>=99 ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Export CI bundle' }));
  await screen.findByText('CI bundle saved.');
  expect(onExportBundle).toHaveBeenCalledWith(['REGISTER=200', 'CALL TX INVITE -> RX INVITE=200 -> TX ACK'], 'asr>=99');
  expect(onRun).not.toHaveBeenCalled();
});

describe('scheduled SIP tests', () => {
  const minute = 60_000;
  const success = Outcome.createFrom({ result: { execution: 'completed', passed: true } });

  beforeEach(async () => {
    const { webcrypto } = await vi.importActual<{ webcrypto: Crypto }>('node:crypto');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    vi.stubGlobal('crypto', webcrypto);
    stored.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    });
    prepare.mockReset().mockResolvedValue(flow);
    api.scheduled.mockReset().mockResolvedValue(success);
    api.listRegisterProfiles.mockReset().mockResolvedValue([]);
    api.busy.mockReset().mockResolvedValue(false);
    api.alert.mockReset().mockResolvedValue(undefined);
    api.navigate.mockReset().mockResolvedValue(undefined);
    api.persist.mockReset().mockResolvedValue(true);
  });

  afterEach(() => {
    act(() => {
      useTestSchedule.setState(useTestSchedule.getInitialState(), true);
      useExecutionStore.getState().actions.reset();
      useScenarioStore.getState().actions.clearScenarioSession('lab');
      useScenarioStore.getState().actions.clearScenarioSession('other');
    });
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const flow = '{"nodes":[{"type":"phone","data":{"dn":"100"}},{"type":"command","data":{"number":"200"}}],"edges":[]}';
  const flowSha256 = '18dff89bc6559a04421c892cffeb49592dc40badb9d33144edea2320df8eaad1';
  const prepare = vi.fn<() => Promise<string | undefined>>();
  const stored = new Map<string, string>();

  function registerProfile(id: string, revision: string): RegisterProfile {
    return { id, revision, name: id, interval: 0, hasDefault: true, defaultAuthId: '', dnCount: 0 };
  }

  function workspace() {
    const onRun = vi.fn<ComponentProps<typeof ScenarioTestWorkspace>['onRun']>().mockResolvedValue(success);
    const listRuns = vi.fn<ComponentProps<typeof ScenarioTestWorkspace>['listRuns']>().mockResolvedValue(new Page());
    const props = {
      open: true, scenarioId: 'lab', scenarioName: 'Lab', loadProfile: [], engineRunning: false, canStop: false,
      listRuns, onRun, onPrepareSchedule: prepare, onStop: async () => {}, onExport: async () => '', onExportBundle: async () => '', onBack: () => {},
    };
    const ui = (changes: Partial<ComponentProps<typeof ScenarioTestWorkspace>> | null = {}) => (
      <I18nProvider>
        <GlobalScheduleBar />
        {changes && <ScenarioTestWorkspace key={changes.scenarioId ?? props.scenarioId} {...props} {...changes} />}
      </I18nProvider>
    );
    const { rerender, unmount } = render(ui());
    return { onRun, listRuns, update: (changes: Parameters<typeof ui>[0]) => rerender(ui(changes)), unmount };
  }

  async function arm() {
    const button = screen.getByRole('button', { name: 'Start schedule' });
    expect(button).toBeEnabled();
    const armed = Promise.withResolvers<void>();
    const unsubscribe = useTestSchedule.subscribe(() => armed.resolve());
    try {
      await act(async () => {
        fireEvent.click(button);
        await armed.promise;
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByRole('time')).toBeVisible();
    } finally {
      unsubscribe();
    }
  }

  async function advance(ms: number) {
    await act(() => vi.advanceTimersByTimeAsync(ms));
  }

  it('saves the approved scenario before arming and refuses to use stale persisted data on a save failure', async () => {
    prepare.mockRejectedValueOnce(new Error('authorization=private-value'));
    const { onRun } = workspace();
    fireEvent.click(screen.getByRole('button', { name: 'Start schedule' }));
    await advance(10 * minute);
    expect(onRun).not.toHaveBeenCalled();
    expect(api.scheduled).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).not.toHaveTextContent('private-value');
    expect(screen.getByRole('button', { name: 'Start schedule' })).toBeEnabled();
  });

  it('waits a full interval after consent and runs the configured checks until stopped', async () => {
    const { onRun } = workspace();
    await advance(10 * minute);
    const [rules, gate] = screen.getAllByRole('textbox');
    fireEvent.change(rules, { target: { value: 'CANCEL=200\nINVITE=487' } });
    fireEvent.change(gate, { target: { value: ' loss<=1 ' } });
    await arm();
    expect(screen.getByRole('time')).toHaveAttribute('datetime', '2026-01-01T10:15:00.000Z');
    await advance(5 * minute - 1);
    expect(api.scheduled).not.toHaveBeenCalled();
    await advance(1);
    expect(api.scheduled).toHaveBeenCalledWith('lab', ['CANCEL=200', 'INVITE=487'], 'loss<=1', expect.any(String),
      '18dff89bc6559a04421c892cffeb49592dc40badb9d33144edea2320df8eaad1', null);
    await advance(5 * minute);
    expect(api.scheduled).toHaveBeenCalledTimes(2);
    expect(api.scheduled.mock.calls[0][3]).not.toBe(api.scheduled.mock.calls[1][3]);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(onRun).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Stop schedule' }));
    await advance(10 * minute);
    expect(api.scheduled).toHaveBeenCalledTimes(2);
  });

  it('approves the profile applied to the scenario once and repeats exactly that approval on every run', async () => {
    api.listRegisterProfiles.mockResolvedValue([registerProfile('office', 'office-r1'), registerProfile('uat', 'uat-r4')]);
    pinRegisterProfile('lab', 'uat');
    workspace();
    await arm();
    api.listRegisterProfiles.mockResolvedValue([registerProfile('office', 'office-r2'), registerProfile('uat', 'uat-r5')]);
    pinRegisterProfile('lab', 'office');

    await advance(5 * minute);
    await advance(5 * minute);

    const approved = { workspaceId: 'default', flowSha256, profileId: 'uat', revision: 'uat-r4' };
    expect(api.scheduled.mock.calls.map(call => [call[0], call[4], call[5]])).toEqual([
      ['lab', flowSha256, approved],
      ['lab', flowSha256, approved],
    ]);
    expect(api.listRegisterProfiles).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (copy: Record<RegisterProfileErrorKey, string>) => string]>([
    ['register_profile_changed', copy => copy.changed],
    ['register_profile_required', copy => copy.required],
    ['start scenario: register_profile_unmatched: 0201, 0202 (+3)', copy => formatMessage(copy.unmatched, { dns: '0201, 0202 (+3)' })],
  ])('stops repeating and explains the profile problem when a run fails with %s', async (failure, explanation) => {
    api.listRegisterProfiles.mockResolvedValue([registerProfile('office', 'office-r1')]);
    api.scheduled.mockRejectedValueOnce(new Error(failure));
    workspace();
    await arm();

    await advance(5 * minute);

    expect(api.scheduled).toHaveBeenCalledExactlyOnceWith('lab', ['INVITE=200'], '', expect.any(String), flowSha256,
      { workspaceId: 'default', flowSha256, profileId: 'office', revision: 'office-r1' });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(explanation(getTranslations('en').registerProfiles.errors));
    expect(alert).not.toHaveTextContent('register_profile_');
    expect(within(alert).getByRole('button', { name: 'Open test workspace' })).toBeVisible();
    expect(screen.queryByRole('time')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start schedule' })).toBeEnabled();
    expect(api.alert).not.toHaveBeenCalled();

    await advance(10 * minute);

    expect(api.scheduled).toHaveBeenCalledTimes(1);
  });

  it('skips busy intervals without queueing a run behind a manual call or another scenario', async () => {
    const { onRun, update } = workspace();
    const { promise, resolve } = Promise.withResolvers<Outcome>();
    onRun.mockReturnValueOnce(promise);
    const interval = screen.getByRole('spinbutton', { name: 'Interval (minutes)' });
    for (const value of ['', '0', '0.5', '999999']) {
      fireEvent.change(interval, { target: { value } });
      expect(screen.getByRole('button', { name: 'Start schedule' })).toBeDisabled();
    }
    fireEvent.change(interval, { target: { value: '1' } });
    await arm();
    fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
    update(null);
    await advance(2 * minute);
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(api.scheduled).not.toHaveBeenCalled();
    await act(async () => resolve(success));
    api.busy.mockResolvedValueOnce(true);
    await advance(minute);
    await advance(minute - 1);
    expect(api.scheduled).not.toHaveBeenCalled();
    await advance(1);
    expect(api.scheduled).toHaveBeenCalledTimes(1);
  });

  it('keeps the approved scenario and due time through navigation, not the old or the new editor callback', async () => {
    const { onRun, update, unmount } = workspace();
    const [rules, gate] = screen.getAllByRole('textbox');
    fireEvent.change(rules, { target: { value: 'REGISTER=200' } });
    fireEvent.change(gate, { target: { value: 'asr>=99' } });
    await arm();
    await advance(2 * minute);
    update(null);
    await advance(minute);
    unmount();
    const other = workspace();
    other.update({ scenarioId: 'other', scenarioName: 'Other' });
    act(() => useScenarioStore.getState().actions.setDirty('other', true));
    await advance(2 * minute);
    expect(api.scheduled).toHaveBeenCalledExactlyOnceWith('lab', ['REGISTER=200'], 'asr>=99', expect.any(String), expect.any(String), null);
    expect(onRun).not.toHaveBeenCalled();
    expect(other.onRun).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Start schedule' })).not.toBeInTheDocument();
    other.update({});
    const [resumedRules, resumedGate] = screen.getAllByRole('textbox');
    expect(resumedRules).toHaveValue('REGISTER=200');
    expect(resumedGate).toHaveValue('asr>=99');
    fireEvent.change(resumedRules, { target: { value: 'BYE=200' } });
    await arm();
    fireEvent.change(resumedGate, { target: { value: 'loss<=1' } });
    await advance(10 * minute);
    expect(api.scheduled).toHaveBeenCalledTimes(1);
  });

  it('requires fresh consent on a scenario edit or PBX settings change even outside the workspace', async () => {
    const { update } = workspace();
    await arm();
    update(null);
    act(() => {
      const { actions } = useScenarioStore.getState();
      actions.setDirty('lab', true);
      actions.setDirty('lab', false);
    });
    await advance(5 * minute);
    expect(api.scheduled).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeVisible();
    update({});
    await arm();
    update(null);
    const { storage } = useAppSettingsStore.persist.getOptions();
    const { pbxInstances } = useAppSettingsStore.getState();
    useAppSettingsStore.persist.setOptions({ storage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() } });
    try {
      act(() => { useAppSettingsStore.getState().actions.addPbxInstance({ host: 'pbx.invalid' }); });
      await advance(5 * minute);
      expect(api.scheduled).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toBeVisible();
      expect(api.alert).not.toHaveBeenCalled();
    } finally {
      act(() => useAppSettingsStore.setState({ pbxInstances }));
      useAppSettingsStore.persist.setOptions({ storage });
    }
  });

  it('revokes approval for edits made during the transition between route layouts', async () => {
    const view = workspace();
    await arm();
    view.unmount();
    const { actions } = useScenarioStore.getState();
    actions.setDirty('lab', true);
    actions.setDirty('lab', false);
    workspace();
    await advance(5 * minute);
    expect(api.scheduled).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeVisible();
  });

  it('drops consent when leaving the application, even if the browser restores its page', async () => {
    workspace();
    await arm();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await advance(5 * minute);
    expect(api.scheduled).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Start schedule' })).toBeEnabled();
  });

  it.each(['navigate', 'edit'])('does not arm an outdated save after a pending %s', async action => {
    const { update } = workspace();
    const saving = Promise.withResolvers<string>();
    prepare.mockReturnValueOnce(saving.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Start schedule' }));
    await advance(0);
    if (action === 'navigate') update(null);
    else fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'REGISTER=200' } });
    await act(async () => saving.resolve(flow));
    await advance(5 * minute);
    expect(screen.queryByRole('time')).not.toBeInTheDocument();
    expect(api.scheduled).not.toHaveBeenCalled();
  });

  it('does not place a call after the global stop button was pressed during the busy check', async () => {
    const { update } = workspace();
    const checking = Promise.withResolvers<boolean>();
    api.busy.mockReturnValueOnce(checking.promise);
    await arm();
    update(null);
    await advance(5 * minute);
    fireEvent.click(screen.getByRole('button', { name: 'Stop schedule' }));
    await act(async () => checking.resolve(false));
    await advance(10 * minute);
    expect(api.scheduled).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('preserves unsaved edits when returning from another screen and reopens the scheduled workspace', async () => {
    const { update } = workspace();
    await arm();
    update(null);
    api.persist.mockResolvedValueOnce(false);
    const back = screen.getByRole('button', { name: 'Open test workspace' });
    await act(async () => { fireEvent.click(back); });
    expect(api.navigate).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(back); });
    expect(api.navigate).toHaveBeenCalledWith({ to: '/flow/$id', params: { id: 'lab' }, search: { name: 'Lab', testWorkspace: expect.any(Number) } });
  });

  it('reconnects live failure evidence when returning after a response has already arrived', async () => {
    const { update } = workspace();
    const test = Promise.withResolvers<Outcome>();
    api.scheduled.mockReturnValueOnce(test.promise);
    await arm();
    update(null);
    await advance(5 * minute);
    act(() => useExecutionStore.getState().actions.addActionLog({
      timestamp: 100, instanceId: 'desk', nodeId: 'dial', level: 'info', source: 'sip', message: '',
      sipMessage: { callId: 'busy-leg', direction: 'received', messageType: 'response', method: 'INVITE', responseCode: 486 },
    }));
    update({});
    await act(async () => test.resolve(Outcome.createFrom({
      result: {
        execution: 'completed', passed: false,
        checks: [{ method: 'INVITE', code: 200, passed: false, observedCodes: [486] }],
        evidence: { INVITE: [{ direction: 'received', code: 486, callId: 'busy-leg' }] },
      },
    })));
    const panel = screen.getByRole('region', { name: 'Failure diagnosis' });
    fireEvent.click(within(panel).getByRole('button', { name: 'SIP trace' }));
    expect(screen.getByRole('searchbox', { name: 'Filter by Call-ID' })).toHaveValue('busy-leg');
  });

  it('skips a guarded start race and stops without retrying a failed engine check', async () => {
    workspace();
    api.scheduled.mockRejectedValueOnce(new Error('scenario already running'));
    await arm();
    await advance(5 * minute);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop schedule' })).toBeEnabled();
    api.busy.mockRejectedValueOnce(new Error('authorization=private-value'));
    await advance(10 * minute);
    expect(api.scheduled).toHaveBeenCalledTimes(1);
    expect(api.busy).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).not.toHaveTextContent('private-value');
    expect(api.alert).not.toHaveBeenCalled();
  });

  it('does not restart the timer when an in-flight test finishes after scheduling was stopped', async () => {
    workspace();
    const { promise, resolve } = Promise.withResolvers<Outcome>();
    api.scheduled.mockReturnValueOnce(promise);
    await arm();
    await advance(10 * minute);
    fireEvent.click(screen.getByRole('button', { name: 'Stop schedule' }));
    await act(async () => resolve(success));
    await advance(10 * minute);
    expect(api.scheduled).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Test results' })).toBeEnabled();
  });

  it('stops after a launch error without exposing raw details or leaving a stale warning after rearming', async () => {
    workspace();
    api.scheduled.mockRejectedValueOnce(new Error('authorization=private-value'));
    await arm();
    await advance(5 * minute);
    expect(screen.getByRole('alert')).not.toHaveTextContent('private-value');
    await advance(5 * minute);
    expect(api.scheduled).toHaveBeenCalledTimes(1);
    expect(api.alert).not.toHaveBeenCalled();
    await arm();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('refreshes open history when a scheduled run completes, without switching to the live monitor', async () => {
    const { listRuns } = workspace();
    await arm();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'History' })); });
    listRuns.mockResolvedValueOnce(Page.createFrom({ runs: [{ id: 33, scenarioId: 'lab', verdict: { execution: 'completed', passed: true } }] }));
    await advance(5 * minute);
    expect(screen.getByRole('region', { name: 'History' })).toHaveTextContent('#33');
  });

  it('opens the failed scheduled run in history even after a later success', async () => {
    const { update, listRuns } = workspace();
    const verdict = { execution: 'completed', passed: false, checks: [{ method: 'INVITE', code: 200, passed: false, observedCodes: [486] }] };
    api.scheduled.mockResolvedValueOnce(Outcome.createFrom({ testRunId: 42, logRunId: 'trace-42', result: verdict }));
    listRuns.mockResolvedValue(Page.createFrom({ runs: [{ id: 42, scenarioId: 'lab', verdict }] }));
    await arm();
    update(null);
    await advance(5 * minute);
    expect(api.alert).toHaveBeenCalledExactlyOnceWith({ kind: 'schedule', runId: 'trace-42', at: Date.now() });
    await advance(5 * minute);
    expect(api.alert).toHaveBeenCalledTimes(1);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('#42');
    await act(async () => { fireEvent.click(within(alert).getByRole('button', { name: 'View failed run' })); });
    expect(api.navigate).toHaveBeenCalledWith({ to: '/flow/$id', params: { id: 'lab' }, search: { name: 'Lab', testRun: 42, testWorkspace: expect.any(Number) } });
    await act(async () => update({ initialRunId: 42 }));
    expect(listRuns).toHaveBeenCalledWith('lab', 43);
    expect(within(screen.getByRole('region', { name: 'History' })).getByRole('region', { name: 'Failure diagnosis' })).toHaveTextContent('486');
  });

  it('links an unsaved failure to live results and does not flag a stopped test as a failure', async () => {
    workspace();
    api.scheduled.mockResolvedValueOnce(Outcome.createFrom({ result: { execution: 'stopped', passed: false } }))
      .mockResolvedValueOnce(Outcome.createFrom({ result: { execution: 'failed', passed: false } }));
    await arm();
    await advance(5 * minute);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(api.alert).not.toHaveBeenCalled();
    await advance(5 * minute);
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'View failed run' })); });
    expect(screen.getByRole('region', { name: 'Test results' })).toBeInTheDocument();
  });
});
