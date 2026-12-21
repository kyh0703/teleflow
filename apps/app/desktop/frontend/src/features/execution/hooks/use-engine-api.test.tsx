import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { useEngineApi } from './use-engine-api';

const mocks = vi.hoisted(() => ({
  loadScenario: vi.fn(),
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
  useI18n: () => ({ locale: 'en', messages: { pbxConnection: mocks.copy } }),
}));

function profile(id: string, host: string): PbxInstanceSettings {
  return { id, name: id, host, port: '5060', transport: 'UDP', registerInterval: '300' };
}

function setScenario(ids: string[], extra: Record<string, unknown> = {}) {
  mocks.loadScenario.mockResolvedValue({
    flow_data: JSON.stringify({
      nodes: ids.map((pbxInstanceId, index) => ({
        id: `phone-${index}`,
        type: 'phone',
        data: { pbxInstanceId, ...extra },
      })),
      edges: [],
    }),
  });
}

beforeEach(() => {
  mocks.loadScenario.mockReset();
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
});

describe('useEngineApi.startScenario PBX readiness', () => {
  it('blocks a selected PBX when required REGISTER is missing', async () => {
    mocks.registrationRequired.office = true;
    const { result } = renderHook(() => useEngineApi());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(result.current.startScenario('scenario-1')).rejects.toThrow('REGISTER');

    expect(mocks.startScenario).not.toHaveBeenCalled();
    expect(mocks.check).not.toHaveBeenCalled();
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
    expect(mocks.startScenario).toHaveBeenCalledWith('scenario-1');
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
    expect(mocks.startScenario).toHaveBeenCalledWith('scenario-1');
  });
});
