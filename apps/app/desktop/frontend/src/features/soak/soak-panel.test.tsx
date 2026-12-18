import type { ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { chooseOption } from '@/test/choose-option';
import { SoakStatus } from '../../../bindings/teleflow/internal/app/execution/models';
import { SoakPanel, useSoakActive } from './soak-panel';

const api = vi.hoisted(() => ({
  GetSoakStatus: vi.fn(), StartSoak: vi.fn(), StopSoak: vi.fn(), GetWorkspaces: vi.fn(),
}));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => api);
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => api);
vi.mock('@/features/settings/store/app-settings-store', () => ({
  useAppLocale: () => 'en',
  useAppSettingsActions: () => ({ setLocale: vi.fn() }),
  usePbxInstances: () => [{ id: 'a', name: 'Test', host: 'lab.invalid', port: '8443', transport: 'WSS', wsPath: '/sip', registerInterval: '120' }],
}));
vi.mock('@/features/logs/store/run-log-store', () => ({ openRunLog: vi.fn() }));

function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}><I18nProvider>{children}</I18nProvider></QueryClientProvider>;
}

function show() {
  render(<SoakPanel />, { wrapper: Providers });
}

function select(testId: string, option: string) {
  return chooseOption(screen.getByTestId(testId), option);
}

function enterNumber(testId: string, value: string) {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

beforeEach(() => {
  vi.resetAllMocks();
  api.GetSoakStatus.mockResolvedValue(new SoakStatus({ state: 'idle' }));
  api.GetWorkspaces.mockResolvedValue({ activeId: 'default', nextId: 'default', workspaces: [{ id: 'default', name: 'Lab', production: false }] });
});

describe('soak controls', () => {
  it('changes the embedded preset without carrying a call destination or password into registration', async () => {
    const { rerender } = render(<SoakPanel embedded preset="call" />, { wrapper: Providers });
    const destination = await screen.findByLabelText('Destination');
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Extension'), { target: { value: '401' } });
    fireEvent.change(destination, { target: { value: '402' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'call-only' } });
    rerender(<SoakPanel embedded preset="loopback" />);
    expect(screen.getByTestId('soak-loss')).toBeVisible();
    expect(screen.queryByLabelText('Extension')).not.toBeInTheDocument();
    rerender(<SoakPanel embedded preset="registration" />);
    expect(screen.queryByLabelText('Destination')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    await waitFor(() => expect(screen.getByTestId('soak-start')).toBeEnabled());
    expect(api.StartSoak).not.toHaveBeenCalled();
    const run = new SoakStatus({ state: 'starting', mode: 'registration', runId: 'register', durationSeconds: 86400 });
    api.StartSoak.mockResolvedValue(run);
    api.GetSoakStatus.mockResolvedValue(run);
    fireEvent.click(screen.getByTestId('soak-start'));
    expect(await screen.findByTestId('soak-stop')).toBeEnabled();
    expect(screen.queryByLabelText('Extension')).not.toBeInTheDocument();
    const [request] = api.StartSoak.mock.calls[0];
    expect(request).toMatchObject({ mode: 'registration', phone: { extension: '401' } });
    expect(request.phone).not.toHaveProperty('targetNumber');
    expect(request.phone).not.toHaveProperty('authPassword');
  });

  it('rediscovers a run on desk re-entry and stops polling after the final status', async () => {
    vi.useFakeTimers();
    try {
      const first = renderHook(useSoakActive, { wrapper: Providers });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(first.result.current).toBe(false);
      expect(api.GetSoakStatus).toHaveBeenCalledTimes(1);
      first.unmount();

      const run = new SoakStatus({ state: 'stopping', mode: 'call', runId: 'return', durationSeconds: 60 });
      api.GetSoakStatus.mockResolvedValueOnce(run).mockResolvedValue(new SoakStatus({ ...run, state: 'stopped' }));
      const next = renderHook(useSoakActive, { wrapper: Providers });
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
      expect(next.result.current).toBe(true);
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(next.result.current).toBe(false);
      expect(api.GetSoakStatus).toHaveBeenCalledTimes(3);
      next.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reopens completed registration metrics next to a different setup without showing call media', async () => {
    api.GetSoakStatus.mockResolvedValue(new SoakStatus({
      state: 'completed', runId: 'registered', mode: 'registration', extension: '310', host: 'lab.invalid',
      durationSeconds: 3605, elapsedSeconds: 3605, registerOk: 31,
    }));
    render(<SoakPanel embedded preset="call" />, { wrapper: Providers });
    const result = within(await screen.findByRole('region', { name: 'Test results' }));
    expect(result.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '01:00:05 / 01:00:05');
    expect(result.getByText('31')).toBeVisible();
    expect(result.queryByRole('heading', { name: 'RTP' })).not.toBeInTheDocument();
    expect(result.queryByRole('button', { name: 'Stop test' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Destination')).toBeEnabled();
    expect(api.StartSoak).not.toHaveBeenCalled();
  });

  it('keeps PBX credentials out of loopback and updates the desk from launch through stop', async () => {
    const desk = renderHook(useSoakActive, { wrapper: Providers });
    show();
    await screen.findByLabelText('Extension');
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'not-for-loopback' } });
    await select('soak-mode', 'Loopback RTP faults');
    await select('soak-duration', 'Custom seconds');
    enterNumber('soak-seconds', '259201');
    expect(screen.getByTestId('soak-start')).toBeDisabled();
    enterNumber('soak-seconds', '5');
    enterNumber('soak-delay', '100');
    enterNumber('soak-jitter', '20');
    enterNumber('soak-loss', '10');
    await waitFor(() => expect(screen.getByTestId('soak-start')).toBeEnabled());
    expect(api.StartSoak).not.toHaveBeenCalled();
    const active = new SoakStatus({ state: 'running', mode: 'loopback', runId: 'only-me', durationSeconds: 5 });
    api.StartSoak.mockResolvedValue(active);
    api.GetSoakStatus.mockResolvedValue(active);
    fireEvent.click(screen.getByTestId('soak-start'));
    const stop = await screen.findByTestId('soak-stop');
    await waitFor(() => expect(desk.result.current).toBe(true));
    expect(screen.queryByTestId('soak-start')).not.toBeInTheDocument();
    expect(screen.queryByTestId('soak-mode')).not.toBeInTheDocument();
    expect(api.StartSoak).toHaveBeenCalledWith({ mode: 'loopback', durationSeconds: 5, delayMs: 100, jitterMs: 20, lossPercent: 10 });
    api.GetSoakStatus.mockResolvedValue(new SoakStatus({ ...active, state: 'stopped' }));
    fireEvent.click(stop);
    expect(await screen.findByTestId('soak-delay')).toHaveValue(100);
    await waitFor(() => expect(desk.result.current).toBe(false));
    expect(screen.getByTestId('soak-seconds')).toHaveValue(5);
    expect(api.StopSoak).toHaveBeenCalledWith('only-me');
    expect(screen.queryByTestId('soak-stop')).not.toBeInTheDocument();
  });

  it('previews the added jitter range and clears only the impairment settings without starting a run', async () => {
    show();
    await screen.findByLabelText('Extension');
    await select('soak-mode', 'Loopback RTP faults');
    await select('soak-duration', 'Custom seconds');
    enterNumber('soak-seconds', '45');
    enterNumber('soak-delay', '100');
    enterNumber('soak-jitter', '20');
    enterNumber('soak-loss', '5');
    expect(screen.getByText(/100–120 ms/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear impairments' }));
    expect(screen.getByTestId('soak-delay')).toHaveValue(0);
    expect(screen.getByTestId('soak-jitter')).toHaveValue(0);
    expect(screen.getByTestId('soak-loss')).toHaveValue(0);
    expect(screen.getByTestId('soak-seconds')).toHaveValue(45);
    expect(api.StartSoak).not.toHaveBeenCalled();
  });

  it('snapshots the registered PBX, drops simulated faults and reports early disconnection without redial', async () => {
    show();
    await screen.findByLabelText('Extension');
    await select('soak-mode', 'Loopback RTP faults');
    enterNumber('soak-loss', '70');
    await select('soak-mode', 'PBX call');
    await select('soak-duration', '72 hours');
    fireEvent.change(screen.getByLabelText('Extension'), { target: { value: '401' } });
    fireEvent.change(screen.getByLabelText('Destination'), { target: { value: '402' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    await waitFor(() => expect(screen.getByTestId('soak-start')).toBeEnabled());
    const failure = new SoakStatus({ state: 'failed', mode: 'call', runId: 'call', durationSeconds: 259200, error: 'Peer disconnected', alertCount: 1 });
    api.StartSoak.mockResolvedValue(failure);
    api.GetSoakStatus.mockResolvedValue(failure);
    fireEvent.click(screen.getByTestId('soak-start'));
    expect(await screen.findByText('Peer disconnected')).toBeInTheDocument();
    expect(api.StartSoak).toHaveBeenCalledTimes(1);
    expect(api.StartSoak).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'call', durationSeconds: 259200, delayMs: 0, jitterMs: 0, lossPercent: 0,
      phone: expect.objectContaining({ extension: '401', targetNumber: '402', authId: '401', authPassword: 'secret', pbxPort: 8443, wsPath: '/sip', registerIntervalSeconds: 120 }),
    }));
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('blocks even a loopback launch while the current workspace is production', async () => {
    api.GetWorkspaces.mockResolvedValue({ activeId: 'default', nextId: 'lab', workspaces: [{ id: 'default', name: 'Live', production: true }, { id: 'lab', production: false }] });
    show();
    expect(await screen.findByText(/disabled in production/)).toBeInTheDocument();
    expect(await screen.findByTestId('soak-start')).toBeDisabled();
    expect(api.StartSoak).not.toHaveBeenCalled();
  });
});
