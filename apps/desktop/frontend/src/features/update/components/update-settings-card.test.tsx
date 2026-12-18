import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateSettingsCard } from './update-settings-card';
import {
  CheckForUpdates,
  DownloadUpdate,
  GetUpdateStatus,
  RestartToUpdate,
  SetAutoUpdate,
} from '../../../../bindings/teleflow/internal/adapters/wails/binding/updatebinding';
import type { UpdateStateDTO as UpdateState } from '../../../../bindings/teleflow/internal/adapters/wails/binding/models';

const copy = {
  title: 'Application updates',
  description: 'TeleFlow checks GitHub releases for updates.',
  check: 'Check for updates',
  checking: 'Checking…',
  appVersion: 'Version',
  autoUpdate: 'Update automatically',
  autoUpdateHint: 'Check for updates in the background and download them when available.',
  statusIdle: 'Not checked yet.',
  statusChecking: 'Checking for updates…',
  statusCurrent: 'TeleFlow is up to date.',
  statusAvailable: 'Version {version} is available.',
  statusDownloading: 'Downloading and preparing the update…',
  statusReady: 'The update is ready. Restart TeleFlow to finish.',
  statusError: 'Update check failed.',
  download: 'Download update',
  restart: 'Restart and update',
  close: 'Close',
  releaseNotes: 'Release notes',
};

const wailsEvents = vi.hoisted(() => ({
  handlers: new Map<string, (event: { data: unknown }) => void>(),
}));

vi.mock('@wailsio/runtime', async (original) => ({
  ...(await original<typeof import('@wailsio/runtime')>()),
  Events: {
    On(name: string, handler: (event: { data: unknown }) => void) {
      wailsEvents.handlers.set(name, handler);
      return () => { wailsEvents.handlers.delete(name); };
    },
  },
}));

const baseState: UpdateState = {
  appVersion: '0.1.0',
  autoUpdate: true,
  status: 'idle',
  remoteVersion: '',
  updateAvailable: false,
  platformKey: 'macos-arm64',
  size: 0,
  releaseNotes: '',
  error: '',
};

const availableState: UpdateState = {
  ...baseState,
  status: 'available',
  remoteVersion: '0.2.0',
  updateAvailable: true,
  size: 1048576,
  releaseNotes: 'Audio fixes',
};

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    messages: {
      settingsGeneral: {
        updates: copy,
      },
    },
  }),
}));

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/updatebinding', () => ({
  CheckForUpdates: vi.fn(),
  DownloadUpdate: vi.fn(),
  GetUpdateStatus: vi.fn(),
  RestartToUpdate: vi.fn(),
  SetAutoUpdate: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(GetUpdateStatus).mockResolvedValue(baseState);
  vi.mocked(CheckForUpdates).mockResolvedValue({ ...baseState, status: 'up-to-date' });
  vi.mocked(SetAutoUpdate).mockResolvedValue({ ...baseState, autoUpdate: false });
  vi.mocked(DownloadUpdate).mockResolvedValue({ ...availableState, status: 'ready' });
  vi.mocked(RestartToUpdate).mockResolvedValue(undefined);
});

describe('UpdateSettingsCard', () => {
  it('shows the version and toggles automatic updates without any manifest field', async () => {
    render(<UpdateSettingsCard />);

    expect(await screen.findByText('0.1.0')).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    const toggle = screen.getByRole('switch', { name: 'Update automatically' });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => expect(SetAutoUpdate).toHaveBeenCalledWith(false));
    await waitFor(() => expect(toggle).not.toBeChecked());
  });

  it('checks for updates from the button and shows the result in a modal', async () => {
    vi.mocked(CheckForUpdates).mockResolvedValue(availableState);
    render(<UpdateSettingsCard />);

    await screen.findByText('0.1.0');
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));

    const dialog = await screen.findByRole('dialog', { name: 'Application updates' });
    expect(CheckForUpdates).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Version 0.2.0 is available.')).toBeVisible();
    expect(screen.getByText('Audio fixes')).toBeVisible();
    expect(dialog).toHaveTextContent('Audio fixes');
  });

  it('downloads the update and restarts to apply it', async () => {
    vi.mocked(CheckForUpdates).mockResolvedValue(availableState);
    render(<UpdateSettingsCard />);

    await screen.findByText('0.1.0');
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    await screen.findByRole('button', { name: 'Download update' });
    fireEvent.click(screen.getByRole('button', { name: 'Download update' }));

    await waitFor(() => expect(DownloadUpdate).toHaveBeenCalledTimes(1));
    const restart = await screen.findByRole('button', { name: 'Restart and update' });
    fireEvent.click(restart);
    await waitFor(() => expect(RestartToUpdate).toHaveBeenCalledTimes(1));
  });

  it('shows an up-to-date result inside the modal and can close it', async () => {
    render(<UpdateSettingsCard />);

    await screen.findByText('0.1.0');
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));

    expect(await screen.findByText('TeleFlow is up to date.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Download update' })).not.toBeInTheDocument();
    const closeButtons = screen.getAllByRole('button', { name: 'Close' });
    fireEvent.click(closeButtons[closeButtons.length - 1]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows download progress from updater events and marks the update ready when staged', async () => {
    const pending = Promise.withResolvers<UpdateState>();
    vi.mocked(CheckForUpdates).mockResolvedValue(availableState);
    vi.mocked(DownloadUpdate).mockImplementation((() => pending.promise) as unknown as typeof DownloadUpdate);
    vi.mocked(GetUpdateStatus).mockResolvedValue({ ...availableState, status: 'ready' });
    render(<UpdateSettingsCard />);

    await screen.findByText('0.1.0');
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    await screen.findByRole('button', { name: 'Download update' });
    fireEvent.click(screen.getByRole('button', { name: 'Download update' }));
    await waitFor(() => expect(DownloadUpdate).toHaveBeenCalledTimes(1));

    act(() => {
      wailsEvents.handlers.get('wails:updater:download-progress')?.({ data: { written: 45, total: 100 } });
    });
    const progress = await screen.findByRole('progressbar');
    expect(progress).toHaveAttribute('aria-valuenow', '45');
    expect(screen.getByText('45%')).toBeVisible();

    await act(async () => {
      wailsEvents.handlers.get('wails:updater:update-ready')?.({ data: { version: '0.2.0' } });
      await Promise.resolve();
    });
    expect(await screen.findByRole('button', { name: 'Restart and update' })).toBeVisible();
    pending.resolve({ ...availableState, status: 'ready' });
  });

  it('keeps the last update error visible in the modal', async () => {
    vi.mocked(CheckForUpdates).mockResolvedValue({ ...baseState, status: 'error', error: 'rate limited' });
    render(<UpdateSettingsCard />);

    await screen.findByText('0.1.0');
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));

    expect(await screen.findByText('rate limited')).toBeVisible();
  });
});
