import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { chooseOption } from '@/test/choose-option';
import { CaptureSaveControls, CaptureIndicator } from './capture-save-controls';

const api = vi.hoisted(() => ({
  StartLocalPCAP: vi.fn(),
  StopLocalPCAP: vi.fn(),
  LocalPCAPStatus: vi.fn(),
  PreviewSavedPCAP: vi.fn(),
  OpenLocalPCAPFolder: vi.fn(),
}));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => api);
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));
vi.mock('@wailsio/runtime', () => ({ System: { IsDesktop: () => false } }));
beforeEach(() => {
  vi.resetAllMocks();
  api.LocalPCAPStatus.mockResolvedValue({ active: false, name: '' });
});

it('never saves packets without consent, keeps stop accessible on navigation and opens the closed capture', async () => {
  const preview = vi.fn();
  const closed = { active: false, name: 'lab.pcap', packets: 5, bytes: 1500, dropped: 1, error: '' };
  api.StartLocalPCAP.mockResolvedValue({ ...closed, active: true, endsAt: Date.now() + 60000 });
  api.StopLocalPCAP.mockResolvedValue(closed);
  api.PreviewSavedPCAP.mockResolvedValue({ token: 'ready' });
  const view = render(
    <>
      <CaptureIndicator />
      <CaptureSaveControls onPreview={preview} />
    </>,
  );
  const start = await screen.findByRole('button', { name: 'Start PCAP' });
  await chooseOption(screen.getByRole('combobox', { name: 'Capture duration' }), '3 min');
  expect(start).toBeDisabled();
  expect(api.StartLocalPCAP).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  expect(await screen.findByRole('button', { name: 'Stop PCAP' })).toBeVisible();
  expect(api.StartLocalPCAP).toHaveBeenCalledWith(180, true);
  view.rerender(
    <>
      <CaptureIndicator />
    </>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Stop PCAP' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop PCAP' })).toBeNull());
  api.LocalPCAPStatus.mockResolvedValue(closed);
  view.rerender(
    <>
      <CaptureIndicator />
      <CaptureSaveControls onPreview={preview} />
    </>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Analyze saved PCAP' }));
  await waitFor(() => expect(preview).toHaveBeenCalledWith({ token: 'ready' }));
  expect(screen.getByRole('checkbox')).not.toBeChecked();
});
