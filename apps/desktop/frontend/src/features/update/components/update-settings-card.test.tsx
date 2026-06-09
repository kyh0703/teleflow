import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateSettingsCard } from './update-settings-card';
import {
  CheckForUpdates,
  GetUpdateStatus,
  SaveManifestURL,
} from '../../../../bindings/teleflow/internal/adapters/wails/binding/updatebinding';
import { Status } from '../../../../bindings/teleflow/internal/core/update/domain/models';
import type { State as UpdateState } from '../../../../bindings/teleflow/internal/app/update/models';

const copy = {
  title: 'Updates',
  description: 'Configure update manifest checks.',
  inputLabel: 'Manifest URL',
  placeholder: 'https://updates.example.com/teleflow/update.json',
  save: 'Save',
  check: 'Check',
  saveSuccess: 'Saved',
  appVersion: 'App version',
  platform: 'Platform',
  status: 'Status',
  statusIdle: 'Not checked',
  statusCurrent: 'Up to date',
  statusAvailable: 'Update available: {version}',
  statusError: 'Update check failed',
};

const baseState: UpdateState = {
  appVersion: '0.1.0',
  manifestUrl: '',
  status: Status.StatusIdle,
  remoteVersion: '',
  updateAvailable: false,
  platformKey: 'linux-amd64',
  downloadUrl: '',
  size: 0,
  checksum: '',
  mandatory: false,
  releaseNotes: '',
  error: '',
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
  GetUpdateStatus: vi.fn(),
  SaveManifestURL: vi.fn(),
}));

describe('UpdateSettingsCard', () => {
  beforeEach(() => {
    vi.mocked(GetUpdateStatus).mockReset();
    vi.mocked(SaveManifestURL).mockReset();
    vi.mocked(CheckForUpdates).mockReset();
    vi.mocked(GetUpdateStatus).mockResolvedValue(baseState);
  });

  it('saves the edited manifest URL before checking for updates', async () => {
    const editedURL = 'https://updates.example.com/teleflow/update.json';
    vi.mocked(SaveManifestURL).mockResolvedValue({
      ...baseState,
      manifestUrl: editedURL,
    });
    vi.mocked(CheckForUpdates).mockResolvedValue({
      ...baseState,
      manifestUrl: editedURL,
      status: Status.StatusCurrent,
    });

    render(<UpdateSettingsCard />);

    const input = await screen.findByLabelText('Manifest URL');
    fireEvent.change(input, { target: { value: editedURL } });
    fireEvent.click(screen.getByRole('button', { name: /check/i }));

    await waitFor(() => expect(SaveManifestURL).toHaveBeenCalledWith(editedURL));
    expect(CheckForUpdates).toHaveBeenCalledTimes(1);
    expect(vi.mocked(SaveManifestURL).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(CheckForUpdates).mock.invocationCallOrder[0]
    );
  });

  it('checks immediately when the manifest URL is already saved', async () => {
    const savedURL = 'https://updates.example.com/teleflow/update.json';
    vi.mocked(GetUpdateStatus).mockResolvedValue({
      ...baseState,
      manifestUrl: savedURL,
    });
    vi.mocked(CheckForUpdates).mockResolvedValue({
      ...baseState,
      manifestUrl: savedURL,
      status: Status.StatusCurrent,
    });

    render(<UpdateSettingsCard />);

    await screen.findByDisplayValue(savedURL);
    fireEvent.click(screen.getByRole('button', { name: /check/i }));

    await waitFor(() => expect(CheckForUpdates).toHaveBeenCalledTimes(1));
    expect(SaveManifestURL).not.toHaveBeenCalled();
  });
});
