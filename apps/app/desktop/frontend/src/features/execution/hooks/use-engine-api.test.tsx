import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRegisterOverlay, pinRegisterProfile, setDefaultRegisterProfile } from '@/features/register-profiles/overlay-store';
import type { RegisterProfile } from '@/features/register-profiles/types';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { workspaceQuery } from '@/features/workspaces/initialize';
import queryClient from '@/lib/query-client';
import { useEngineApi } from './use-engine-api';

const mocks = vi.hoisted(() => ({
  loadScenario: vi.fn(),
  listRegisterProfiles: vi.fn(),
  startScenario: vi.fn(),
  runTest: vi.fn(),
  registrations: vi.fn(),
  check: vi.fn(),
  profiles: [] as Array<{ id: string; name: string; host: string; port: string; transport: 'UDP' | 'TCP' | 'TLS' | 'WS' | 'WSS'; registerInterval: string; registrationPolicy?: string; secondaryId?: string }>,
  registrationRequired: {} as Record<string, boolean>,
  monitorPreferences: {} as Record<string, boolean>,
  copy: {
    scenarioRegisterNotReady: 'The selected PBX REGISTER is not ready.',
    scenarioMonitorFailed: 'The selected PBX OPTIONS monitor is not healthy.',
    scenarioPbxStateUnavailable: 'Could not verify PBX registration or monitoring.',
    responded: 'OPTIONS response',
    authentication: 'Authentication required.',
    refused: 'Request refused.',
    notFound: 'Destination not found.',
    unsupported: 'OPTIONS is not supported.',
    serverError: 'PBX server error.',
    redirected: 'Request redirected.',
    timeout: 'No OPTIONS response',
    timeoutHint: 'Check the network.',
    dns: 'DNS failed',
    dnsHint: 'Check DNS.',
    tls: 'TLS failed',
    tlsHint: 'Check TLS.',
    network: 'Connection failed',
    networkHint: 'Check the network.',
    invalid: 'Invalid PBX settings',
    invalidHint: 'Check the settings.',
    license: 'License required',
    licenseHint: 'Check the license.',
  },
  profileErrors: {
    required: 'Pick a REGISTER profile first.',
    unmatched: 'No account for DN {dns}.',
    changed: 'The profile changed. Run again.',
    unavailable: 'The profile store is locked.',
    invalid: 'Check the profile.',
    conflict: 'Profile name taken.',
    migrationRequired: 'Move the old credentials first.',
  },
}));

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  StartScenario: mocks.startScenario,
  RunScenarioTest: mocks.runTest,
  ListScenarioTestRuns: vi.fn(),
  SaveScenarioTestReport: vi.fn(),
  StopScenario: vi.fn(),
  IsRunning: vi.fn(),
  DeviceRegistrations: mocks.registrations,
  CheckPbxConnection: mocks.check,
  StartDeviceRegistration: vi.fn(),
  StopDeviceRegistration: vi.fn(),
}));

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding', () => ({
  LoadScenario: mocks.loadScenario,
}));

vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: mocks.listRegisterProfiles,
}));

vi.mock('@/features/settings/store/app-settings-store', () => ({
  usePbxInstances: () => mocks.profiles,
}));

vi.mock('@/features/settings/hooks/use-device-registrations', () => ({
  isDeviceActive: (status?: { phase: string }) => status?.phase === 'registering' || status?.phase === 'registered' || status?.phase === 'stopping',
  getPbxRegistrationPreference: (id: string) => mocks.registrationRequired[id],
  isPbxRegistrationRequired: (id: string, status?: { phase: string }) =>
    mocks.registrationRequired[id] ?? Boolean(status && status.phase !== 'stopped'),
}));

vi.mock('@/features/settings/hooks/use-pbx-monitoring', () => ({
  getPbxMonitorPreference: (id: string) => mocks.monitorPreferences[id],
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: 'en',
    messages: {
      pbxConnection: mocks.copy,
      registerProfiles: { errors: mocks.profileErrors },
    },
  }),
}));

const flowSha256 = '18dff89bc6559a04421c892cffeb49592dc40badb9d33144edea2320df8eaad1';
const laterFlowSha256 = '9884ef1bc69c271eb60b4a1cc38df41f5d770c02d51a3eaca127bb684101fe28';
const stored = new Map<string, string>();

function profile(id: string, host: string): PbxInstanceSettings {
  return { id, name: id, host, port: '5060', transport: 'UDP', registerInterval: '300' };
}

function registerProfile(id: string, revision: string): RegisterProfile {
  return { id, revision, name: id, interval: 0, hasDefault: true, defaultAuthId: '', dnCount: 0 };
}

function approval(profileId: string, revision: string) {
  return { workspaceId: 'workspace-a', flowSha256, profileId, revision };
}

function setScenario(ids: string[], extra: Record<string, unknown> = {}) {
  mocks.loadScenario.mockResolvedValue({
    id: 'scenario-1',
    flow_data: JSON.stringify({
      nodes: ids.map((pbxInstanceId, index) => ({
        id: `phone-${index}`,
        type: 'phone',
        data: { pbxInstanceId, ...extra },
      })),
      edges: [],
    }),
    flow_sha256: flowSha256,
  });
}

beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
  mocks.loadScenario.mockReset();
  mocks.listRegisterProfiles.mockReset().mockResolvedValue([]);
  mocks.startScenario.mockReset().mockResolvedValue(undefined);
  mocks.runTest.mockReset().mockResolvedValue(undefined);
  mocks.registrations.mockReset().mockResolvedValue({});
  mocks.check.mockReset().mockResolvedValue({ status: 'responded', code: 200, elapsedMs: 4 });
  mocks.profiles = [profile('office', 'office.test'), profile('backup', 'backup.test')];
  mocks.registrationRequired = {};
  mocks.monitorPreferences = {};
  setScenario(['office']);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useEngineApi.startScenario PBX readiness', () => {
  it('blocks a selected PBX when required REGISTER is missing, before any profile is read', async () => {
    mocks.registrationRequired.office = true;
    const { result } = renderHook(() => useEngineApi());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(result.current.startScenario('scenario-1')).rejects.toThrow('REGISTER');

    expect(mocks.startScenario).not.toHaveBeenCalled();
    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.listRegisterProfiles).not.toHaveBeenCalled();
  });

  it('blocks a selected PBX when enabled OPTIONS monitoring fails even if the scenario monitor is off', async () => {
    setScenario(['office'], { monitorEnabled: false });
    mocks.monitorPreferences.office = true;
    mocks.check.mockResolvedValue({ status: 'responded', code: 503, elapsedMs: 9 });
    const { result } = renderHook(() => useEngineApi());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(result.current.startScenario('scenario-1')).rejects.toThrow('PBX server error.');

    expect(mocks.check).toHaveBeenCalledTimes(1);
    expect(mocks.startScenario).not.toHaveBeenCalled();
  });

  it('blocks manual scenario tests when selected PBX OPTIONS monitoring fails', async () => {
    mocks.monitorPreferences.office = true;
    mocks.check.mockResolvedValue({ status: 'responded', code: 503, elapsedMs: 9 });
    const { result } = renderHook(() => useEngineApi());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(result.current.runScenarioTest('scenario-1', [], '', 'test-run')).rejects.toThrow('PBX server error.');

    expect(mocks.runTest).not.toHaveBeenCalled();
  });

  it('ignores unhealthy PBXs that the scenario does not select', async () => {
    mocks.registrationRequired.backup = true;
    mocks.monitorPreferences.backup = true;
    mocks.registrations.mockResolvedValue({ backup: { phase: 'failed', error: 'SIP 403' } });
    const { result } = renderHook(() => useEngineApi());

    await result.current.startScenario('scenario-1');

    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.startScenario).toHaveBeenCalledWith('scenario-1', null);
  });

  it('blocks a selected configured backup PBX when its required REGISTER is missing', async () => {
    mocks.profiles = [
      { ...profile('office', 'office.test'), registrationPolicy: 'dual', secondaryId: 'backup' },
      profile('backup', 'backup.test'),
    ];
    setScenario(['office'], { registrationPolicy: 'dual' });
    mocks.registrationRequired.backup = true;
    mocks.registrations.mockResolvedValue({ backup: { phase: 'failed', error: 'SIP 403' } });
    const { result } = renderHook(() => useEngineApi());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(result.current.startScenario('scenario-1')).rejects.toThrow('REGISTER');
    expect(mocks.startScenario).not.toHaveBeenCalled();
  });

  it('blocks a selected PBX when required status cannot be read', async () => {
    mocks.registrationRequired.office = true;
    mocks.registrations.mockRejectedValueOnce(new Error('status unavailable'));
    const { result } = renderHook(() => useEngineApi());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(result.current.startScenario('scenario-1')).rejects.toThrow('Could not verify PBX registration or monitoring.');
    expect(mocks.startScenario).not.toHaveBeenCalled();
  });

  it('checks only selected enabled PBX settings before starting', async () => {
    mocks.registrationRequired.office = true;
    mocks.monitorPreferences.office = true;
    mocks.registrations.mockResolvedValue({ office: { phase: 'registered', deviceId: '100' } });
    const { result } = renderHook(() => useEngineApi());

    await result.current.startScenario('scenario-1');

    expect(mocks.check).toHaveBeenCalledWith(expect.objectContaining({ host: 'office.test' }));
    expect(mocks.startScenario).toHaveBeenCalledWith('scenario-1', null);
  });

  it('checks PBX readiness and approves the profile on one loaded snapshot of the stored scenario', async () => {
    const saved = {
      id: 'scenario-1',
      flow_data: JSON.stringify({ nodes: [{ type: 'phone', data: { pbxInstanceId: 'office' } }] }),
      flow_sha256: flowSha256,
    };
    const later = {
      id: 'scenario-1',
      flow_data: JSON.stringify({ nodes: [{ type: 'phone', data: { pbxInstanceId: 'backup' } }] }),
      flow_sha256: laterFlowSha256,
    };
    mocks.loadScenario.mockReset().mockResolvedValueOnce(saved).mockResolvedValueOnce(later);
    mocks.registrationRequired = { office: true, backup: true };
    mocks.registrations.mockResolvedValue({ office: { phase: 'registered' } });
    mocks.listRegisterProfiles.mockResolvedValue([registerProfile('lab', 'lab-r1')]);
    const { result } = renderHook(() => useEngineApi());

    await result.current.startScenario('scenario-1');

    expect(mocks.loadScenario).toHaveBeenCalledTimes(1);
    expect(mocks.registrations).toHaveBeenCalledTimes(1);
    expect(mocks.startScenario).toHaveBeenCalledExactlyOnceWith('scenario-1', approval('lab', 'lab-r1'));
  });
});

describe('useEngineApi REGISTER profile approval', () => {
  it('starts with the profile pinned to the scenario and the stored flow digest', async () => {
    mocks.listRegisterProfiles.mockResolvedValue([registerProfile('lab', 'lab-r1'), registerProfile('uat', 'uat-r4')]);
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    const { result } = renderHook(() => useEngineApi());

    await result.current.startScenario('scenario-1');

    expect(mocks.startScenario).toHaveBeenCalledExactlyOnceWith('scenario-1', approval('uat', 'uat-r4'));
  });

  it('falls back to the workspace default when another scenario holds the pin', async () => {
    mocks.listRegisterProfiles.mockResolvedValue([registerProfile('lab', 'lab-r1'), registerProfile('uat', 'uat-r4')]);
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-2', 'uat');
    const { result } = renderHook(() => useEngineApi());

    await result.current.startScenario('scenario-1');

    expect(mocks.startScenario).toHaveBeenCalledExactlyOnceWith('scenario-1', approval('lab', 'lab-r1'));
  });

  it('uses the only profile when nothing is pinned or set as the default', async () => {
    mocks.listRegisterProfiles.mockResolvedValue([registerProfile('lab', 'lab-r1')]);
    const { result } = renderHook(() => useEngineApi());

    await result.current.startScenario('scenario-1');

    expect(mocks.startScenario).toHaveBeenCalledExactlyOnceWith('scenario-1', approval('lab', 'lab-r1'));
  });

  it.each([
    ['several profiles exist and none is chosen', [registerProfile('lab', 'lab-r1'), registerProfile('uat', 'uat-r4')]],
    ['no profile exists', []],
  ])('starts without an approval when %s', async (_case, profiles) => {
    mocks.listRegisterProfiles.mockResolvedValue(profiles);
    const { result } = renderHook(() => useEngineApi());

    await result.current.startScenario('scenario-1');

    expect(mocks.startScenario).toHaveBeenCalledExactlyOnceWith('scenario-1', null);
  });

  it('runs once with the requested profile and leaves the pin and the default as they were', async () => {
    mocks.listRegisterProfiles.mockResolvedValue([
      registerProfile('lab', 'lab-r1'), registerProfile('uat', 'uat-r4'), registerProfile('poc', 'poc-r9'),
    ]);
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    const { result } = renderHook(() => useEngineApi());

    await result.current.startScenario('scenario-1', { registerProfileId: 'poc' });

    expect(mocks.startScenario).toHaveBeenCalledExactlyOnceWith('scenario-1', approval('poc', 'poc-r9'));
    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });

    await result.current.startScenario('scenario-1');

    expect(mocks.startScenario).toHaveBeenLastCalledWith('scenario-1', approval('uat', 'uat-r4'));
  });

  it('keeps the requested profile when it retries after a change', async () => {
    mocks.listRegisterProfiles
      .mockResolvedValueOnce([registerProfile('uat', 'uat-r4'), registerProfile('poc', 'poc-r9')])
      .mockResolvedValueOnce([registerProfile('uat', 'uat-r4'), registerProfile('poc', 'poc-r10')]);
    pinRegisterProfile('scenario-1', 'uat');
    mocks.startScenario.mockRejectedValueOnce(new Error('register_profile_changed'));
    const { result } = renderHook(() => useEngineApi());

    await result.current.startScenario('scenario-1', { registerProfileId: 'poc' });

    expect(mocks.startScenario.mock.calls).toEqual([
      ['scenario-1', approval('poc', 'poc-r9')],
      ['scenario-1', approval('poc', 'poc-r10')],
    ]);
  });

  it('does not start or look again when the requested profile no longer exists', async () => {
    mocks.listRegisterProfiles.mockResolvedValue([registerProfile('lab', 'lab-r1')]);
    const { result } = renderHook(() => useEngineApi());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(result.current.startScenario('scenario-1', { registerProfileId: 'deleted' })).rejects.toMatchObject({
      message: 'The profile changed. Run again.',
    });

    expect(mocks.startScenario).not.toHaveBeenCalled();
    expect(mocks.listRegisterProfiles).toHaveBeenCalledTimes(1);
  });

  it('retries once with the newest revision when the profile changed under the run', async () => {
    mocks.listRegisterProfiles
      .mockResolvedValueOnce([registerProfile('lab', 'lab-r1')])
      .mockResolvedValueOnce([registerProfile('lab', 'lab-r2')]);
    mocks.startScenario.mockRejectedValueOnce(new Error('register_profile_changed'));
    const { result } = renderHook(() => useEngineApi());
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await result.current.startScenario('scenario-1');

    expect(mocks.startScenario.mock.calls).toEqual([
      ['scenario-1', approval('lab', 'lab-r1')],
      ['scenario-1', approval('lab', 'lab-r2')],
    ]);
    expect(mocks.loadScenario).toHaveBeenCalledTimes(1);
    expect(mocks.registrations).toHaveBeenCalledTimes(1);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('gives up after one retry and tells the user to run again', async () => {
    mocks.listRegisterProfiles.mockResolvedValue([registerProfile('lab', 'lab-r1')]);
    mocks.startScenario.mockRejectedValue(new Error('register_profile_changed'));
    const { result } = renderHook(() => useEngineApi());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(result.current.startScenario('scenario-1')).rejects.toMatchObject({
      message: 'The profile changed. Run again.',
    });

    expect(mocks.startScenario).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['register_profile_required', 'Pick a REGISTER profile first.'],
    ['start scenario: register_profile_unmatched: 0201, 0202 (+3)', 'No account for DN 0201, 0202 (+3).'],
  ])('explains %s in the user language without a retry and keeps the engine error as its cause', async (failure, message) => {
    const engineError = new Error(failure);
    mocks.listRegisterProfiles.mockResolvedValue([registerProfile('lab', 'lab-r1')]);
    mocks.startScenario.mockRejectedValue(engineError);
    const { result } = renderHook(() => useEngineApi());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const failed = await result.current.startScenario('scenario-1').catch((error: unknown) => error);

    expect(failed).toMatchObject({ message });
    expect((failed as Error).cause).toBe(engineError);
    expect(mocks.startScenario).toHaveBeenCalledTimes(1);
  });

  it('runs a manual test with the applied profile and returns its outcome', async () => {
    const outcome = { logRunId: 'log-1', testRunId: 7 };
    mocks.runTest.mockResolvedValue(outcome);
    mocks.listRegisterProfiles.mockResolvedValue([registerProfile('lab', 'lab-r1'), registerProfile('uat', 'uat-r4')]);
    pinRegisterProfile('scenario-1', 'uat');
    const { result } = renderHook(() => useEngineApi());

    await expect(result.current.runScenarioTest('scenario-1', ['INVITE=200'], 'p95<=300', 'test-run')).resolves.toBe(outcome);

    expect(mocks.runTest).toHaveBeenCalledExactlyOnceWith(
      'scenario-1', ['INVITE=200'], 'p95<=300', 'test-run', approval('uat', 'uat-r4'),
    );
    expect(mocks.loadScenario).toHaveBeenCalledTimes(1);
  });

  it('retries a manual test once after a profile change and reports a second change', async () => {
    const outcome = { logRunId: 'log-2', testRunId: 8 };
    mocks.listRegisterProfiles
      .mockResolvedValueOnce([registerProfile('lab', 'lab-r1')])
      .mockResolvedValue([registerProfile('lab', 'lab-r2')]);
    mocks.runTest.mockRejectedValueOnce(new Error('register_profile_changed')).mockResolvedValueOnce(outcome);
    const { result } = renderHook(() => useEngineApi());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(result.current.runScenarioTest('scenario-1', ['INVITE=200'], '', 'first-run')).resolves.toBe(outcome);

    expect(mocks.runTest.mock.calls).toEqual([
      ['scenario-1', ['INVITE=200'], '', 'first-run', approval('lab', 'lab-r1')],
      ['scenario-1', ['INVITE=200'], '', 'first-run', approval('lab', 'lab-r2')],
    ]);

    mocks.runTest.mockReset().mockRejectedValue(new Error('register_profile_changed'));

    await expect(result.current.runScenarioTest('scenario-1', [], '', 'second-run')).rejects.toMatchObject({
      message: 'The profile changed. Run again.',
    });
    expect(mocks.runTest).toHaveBeenCalledTimes(2);
  });
});
