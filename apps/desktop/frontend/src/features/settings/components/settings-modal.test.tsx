import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { useSettingsModal } from '../store/settings-modal-store';
import { SettingsModal } from './settings-modal';

vi.mock('@/features/settings/components/settings-general-panel', () => ({
  SettingsGeneralPanel: () => <div>General panel content</div>,
}));

vi.mock('@/features/settings/components/settings-panel', () => ({
  SettingsPanel: () => <div>PBX panel content</div>,
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { getTranslations } = await vi.importActual<typeof import('@/lib/i18n/messages')>('@/lib/i18n/messages');
  return { useI18n: () => ({ messages: getTranslations('en') }) };
});

afterEach(() => {
  useSettingsModal.setState({ open: false, section: 'general' });
});

describe('SettingsModal', () => {
  it('renders nothing until opened and switches between general and PBX sections', async () => {
    render(<SettingsModal />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    useSettingsModal.getState().openSettings('general');
    const dialog = await screen.findByRole('dialog', { name: getTranslations('en').settingsModal.title });
    expect(dialog).toBeVisible();
    expect(screen.getByText('General panel content')).toBeVisible();
    expect(screen.getByRole('button', { name: 'General' })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getByRole('button', { name: 'PBX' }));
    await waitFor(() => expect(screen.getByText('PBX panel content')).toBeVisible());
    expect(screen.getByRole('button', { name: 'PBX' })).toHaveAttribute('aria-current', 'page');
  });

  it('opens directly on PBX and closes from the dialog close button', async () => {
    useSettingsModal.getState().openSettings('pbx');
    render(<SettingsModal />);
    expect(await screen.findByText('PBX panel content')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(useSettingsModal.getState().open).toBe(false);
  });
});
