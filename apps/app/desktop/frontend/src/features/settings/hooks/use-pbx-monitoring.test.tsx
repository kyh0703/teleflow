import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppSettingsStore, type PbxInstanceSettings } from '../store/app-settings-store';
import { PBX_MONITOR_INTERVAL_MS, setPbxMonitorEnabled, useMonitorResult, usePbxMonitoring } from './use-pbx-monitoring';

vi.hoisted(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  });
});

const mocks = vi.hoisted(() => ({
  probe: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  devices: {} as Record<string, { phase: string } | undefined>,
}));
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  CheckPbxConnection: mocks.probe,
  DeviceRegistrations: async () => mocks.devices,
}));
vi.mock('./use-device-registrations', () => ({
  isDeviceActive: (device?: { phase?: string }) =>
    device?.phase === 'registering' || device?.phase === 'registered' || device?.phase === 'stopping',
  useDeviceRegistrations: () => ({ registrations: { data: mocks.devices }, pendingIds: [] }),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: 'en', messages: { pbxConnection: { recovered: 'OPTIONS recovered' } } }) }));

function profile(overrides: Partial<PbxInstanceSettings> = {}): PbxInstanceSettings {
  return {
    id: 'pbx-1', name: 'Office', host: 'pbx.example.test', port: '5060', transport: 'UDP',
    registerInterval: '300', ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.probe.mockReset();
  mocks.success.mockReset();
  mocks.error.mockReset();
  mocks.devices = {};
  setPbxMonitorEnabled('pbx-manual', undefined);
  setPbxMonitorEnabled('pbx-disabled', undefined);
  useAppSettingsStore.setState({ pbxInstances: [] });
});

afterEach(() => {
  cleanup();
  setPbxMonitorEnabled('pbx-manual', undefined);
  setPbxMonitorEnabled('pbx-disabled', undefined);
  vi.useRealTimers();
});

describe('usePbxMonitoring', () => {
  it('does not probe profiles without an active device registration', async () => {
    useAppSettingsStore.setState({ pbxInstances: [profile()] });
    renderHook(() => usePbxMonitoring());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.probe).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('probes an explicitly enabled profile without an active registration', async () => {
    const office = profile({ id: 'pbx-manual' });
    setPbxMonitorEnabled(office.id, true);
    mocks.probe.mockResolvedValue({ status: 'responded', code: 200, elapsedMs: 4 });
    useAppSettingsStore.setState({ pbxInstances: [office] });
    renderHook(() => usePbxMonitoring());

    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(mocks.probe).toHaveBeenCalledTimes(1);
  });

  it('honors an explicit off setting while a device is registered', async () => {
    const office = profile({ id: 'pbx-disabled' });
    setPbxMonitorEnabled(office.id, false);
    mocks.devices = { [office.id]: { phase: 'registered' } };
    useAppSettingsStore.setState({ pbxInstances: [office] });
    renderHook(() => usePbxMonitoring());

    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(mocks.probe).not.toHaveBeenCalled();
  });

  it('updates monitor state without sending connection toasts', async () => {
    const office = profile();
    mocks.devices = { [office.id]: { phase: 'registered' } };
    mocks.probe.mockResolvedValue({ status: 'responded', code: 200, elapsedMs: 4 });
    useAppSettingsStore.setState({ pbxInstances: [office] });
    const result = renderHook(() => useMonitorResult(office));
    renderHook(() => usePbxMonitoring());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.probe).toHaveBeenCalledTimes(1);
    expect(result.result.current).toMatchObject({ status: 'responded', code: 200 });

    await act(async () => { await vi.advanceTimersByTimeAsync(PBX_MONITOR_INTERVAL_MS); });
    expect(mocks.probe).toHaveBeenCalledTimes(2);

    mocks.probe.mockResolvedValue({ status: 'timeout', code: 0, elapsedMs: 4000 });
    await act(async () => { await vi.advanceTimersByTimeAsync(PBX_MONITOR_INTERVAL_MS); });
    expect(result.result.current).toMatchObject({ status: 'timeout', elapsedMs: 4000 });

    mocks.probe.mockResolvedValue({ status: 'responded', code: 200, elapsedMs: 5 });
    await act(async () => { await vi.advanceTimersByTimeAsync(PBX_MONITOR_INTERVAL_MS); });
    expect(result.result.current).toMatchObject({ status: 'responded', code: 200, elapsedMs: 5 });
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it('stops probing when registration ends and resumes on a new registration', async () => {
    mocks.devices = { 'pbx-1': { phase: 'registered' } };
    mocks.probe.mockResolvedValue({ status: 'responded', code: 200, elapsedMs: 4 });
    const registered = profile();
    useAppSettingsStore.setState({ pbxInstances: [registered] });
    const view = renderHook(() => usePbxMonitoring());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.probe).toHaveBeenCalledTimes(1);

    mocks.devices = { 'pbx-1': { phase: 'failed' } };
    view.rerender();
    await act(async () => { await vi.advanceTimersByTimeAsync(PBX_MONITOR_INTERVAL_MS * 3); });
    expect(mocks.probe).toHaveBeenCalledTimes(1);

    mocks.devices = { 'pbx-1': { phase: 'registering' } };
    view.rerender();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.probe).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(PBX_MONITOR_INTERVAL_MS); });
    expect(mocks.probe).toHaveBeenCalledTimes(3);
  });

  it('stops before probing the next profile once cancelled', async () => {
    mocks.devices = { a: { phase: 'registered' }, b: { phase: 'registered' } };
    const first = profile({ id: 'a', name: 'A', host: 'a.test' });
    const second = profile({ id: 'b', name: 'B', host: 'b.test' });
    const pending = Promise.withResolvers<unknown>();
    mocks.probe.mockReturnValueOnce(pending.promise);
    useAppSettingsStore.setState({ pbxInstances: [first, second] });
    const view = renderHook(() => usePbxMonitoring());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.probe).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => { pending.resolve({ status: 'responded', code: 200, elapsedMs: 3 }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.probe).toHaveBeenCalledTimes(1);
  });

  it('stores the initial failed probe without a notification', async () => {
    const office = profile();
    mocks.devices = { [office.id]: { phase: 'registered' } };
    mocks.probe.mockResolvedValue({ status: 'responded', code: 503, elapsedMs: 9 });
    useAppSettingsStore.setState({ pbxInstances: [office] });
    const result = renderHook(() => useMonitorResult(office));
    renderHook(() => usePbxMonitoring());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.result.current).toMatchObject({ status: 'responded', code: 503 });
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
  });
});
