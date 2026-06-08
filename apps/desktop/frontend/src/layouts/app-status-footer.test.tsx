import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStatusFooter } from './app-status-footer';

const mocks = vi.hoisted(() => ({
  getAppVersion: vi.fn(),
}));

vi.mock('../../bindings/teleflow/internal/adapters/wails/binding/updatebinding', () => ({
  GetAppVersion: mocks.getAppVersion,
}));

describe('AppStatusFooter', () => {
  beforeEach(() => {
    mocks.getAppVersion.mockReset();
    mocks.getAppVersion.mockResolvedValue('0.1.0');
  });

  it('renders the app version in the global status footer', async () => {
    render(<AppStatusFooter />);

    const statusFooter = screen.getByLabelText('Application status');

    expect(await screen.findByText('v0.1.0')).toBeTruthy();
    expect(statusFooter).toHaveTextContent('© TeleFlow');
  });

  it('keeps a stable fallback label when the app version cannot load', async () => {
    mocks.getAppVersion.mockRejectedValue(new Error('missing version'));

    render(<AppStatusFooter />);

    await waitFor(() => {
      expect(mocks.getAppVersion).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText('v-')).toBeTruthy();
  });
});
