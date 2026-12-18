import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppSettingsStore, type PbxInstanceSettings } from '../store/app-settings-store';
import { PBX_MONITOR_INTERVAL_MS, usePbxMonitoring } from './use-pbx-monitoring';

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
}));
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  CheckPbxConnection: mocks.probe,
}));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: 'en', messages: { pbxConnection: { recovered: 'OPTIONS recovered' } } }) }));

function profile(overrides: Partial<PbxInstanceSettings> = {}): PbxInstanceSettings {
  return {
    id: 'pbx-1', name: 'Office', host: 'pbx.example.test', port: '5060', transport: 'UDP',
    registerInterval: '300', monitorEnabled: true, ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.probe.mockReset();
  mocks.success.mockReset();
  mocks.error.mockReset();
  useAppSettingsStore.setState({ pbxInstances: [] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('usePbxMonitoring', () => {
  it('does not probe profiles without monitoring enabled', async () => {
    useAppSettingsStore.setState({ pbxInstances: [profile({ monitorEnabled: false })] });
    renderHook(() => usePbxMonitoring());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.probe).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('probes enabled profiles on mount and every interval, notifying only on state changes', async () => {
    mocks.probe.mockResolvedValue({ status: 'responded', code: 200, elapsedMs: 4 });
    useAppSettingsStore.setState({ pbxInstances: [profile()] });
    renderHook(() => usePbxMonitoring());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.probe).toHaveBeenCalledTimes(1);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(PBX_MONITOR_INTERVAL_MS); });
    expect(mocks.probe).toHaveBeenCalledTimes(2);
    expect(mocks.error).not.toHaveBeenCalled();

    mocks.probe.mockResolvedValue({ status: 'timeout', code: 0, elapsedMs: 4000 });
    await act(async () => { await vi.advanceTimersByTimeAsync(PBX_MONITOR_INTERVAL_MS); });
    expect(mocks.error).toHaveBeenCalledTimes(1);
    expect(mocks.error.mock.calls[0][0]).toContain('Office');

    mocks.probe.mockResolvedValue({ status: 'responded', code: 200, elapsedMs: 5 });
    await act(async () => { await vi.advanceTimersByTimeAsync(PBX_MONITOR_INTERVAL_MS); });
    expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining('OPTIONS recovered'));
  });

  it('stops probing after monitoring is switched off without remounting and resumes when switched on again', async () => {
    mocks.probe.mockResolvedValue({ status: 'responded', code: 200, elapsedMs: 4 });
    const enabled = profile();
    useAppSettingsStore.setState({ pbxInstances: [enabled] });
    renderHook(() => usePbxMonitoring());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.probe).toHaveBeenCalledTimes(1);

    act(() => useAppSettingsStore.setState({ pbxInstances: [{ ...enabled, monitorEnabled: false }] }));
    await act(async () => { await vi.advanceTimersByTimeAsync(PBX_MONITOR_INTERVAL_MS * 3); });
    expect(mocks.probe).toHaveBeenCalledTimes(1);

    act(() => useAppSettingsStore.setState({ pbxInstances: [enabled] }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.probe).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(PBX_MONITOR_INTERVAL_MS); });
    expect(mocks.probe).toHaveBeenCalledTimes(3);
  });

  it('stops before probing the next profile once cancelled', async () => {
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

  it('reports an immediate failure on the first probe', async () => {
    mocks.probe.mockResolvedValue({ status: 'responded', code: 503, elapsedMs: 9 });
    useAppSettingsStore.setState({ pbxInstances: [profile()] });
    renderHook(() => usePbxMonitoring());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.error).toHaveBeenCalledTimes(1);
    expect(mocks.error.mock.calls[0][0]).toContain('SIP 503');
  });
});
