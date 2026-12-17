import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { useSettingsModal } from '../store/settings-modal-store';
import { SettingsModal } from './settings-modal';

vi.mock('@/features/settings/components/settings-general-panel', () => ({
  SettingsGeneralPanel: () => <div>General panel content</div>,
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { getTranslations } = await vi.importActual<typeof import('@/lib/i18n/messages')>('@/lib/i18n/messages');
  return { useI18n: () => ({ messages: getTranslations('en') }) };
});

afterEach(() => {
  useSettingsModal.setState({ open: false });
});

describe('SettingsModal', () => {
  it('renders nothing until opened', () => {
    render(<SettingsModal />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens general settings and closes from the dialog close button', async () => {
    useSettingsModal.getState().openSettings();
    render(<SettingsModal />);
    const dialog = await screen.findByRole('dialog', { name: getTranslations('en').settingsModal.title });
    expect(dialog).toBeVisible();
    expect(screen.getByText('General panel content')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'PBX' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(useSettingsModal.getState().open).toBe(false);
  });
});
