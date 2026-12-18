import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LicensePanel } from './license-panel';
import { useSettingsModal } from '../store/settings-modal-store';
import queryClient from '@/lib/query-client';

const api = vi.hoisted(() => ({ GetLicenseStatus: vi.fn(), ActivateTrial: vi.fn(), InstallLicense: vi.fn() }));
vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => api);
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: 'ko' }) }));
vi.mock('@wailsio/runtime', () => ({ Browser: { OpenURL: vi.fn() } }));
vi.mock('@tanstack/react-router', () => ({ Link: ({ to, children, disabled, onClick }: { to: string; children: React.ReactNode; disabled?: boolean; onClick?: (event: React.MouseEvent) => void }) => <a href={to} aria-disabled={disabled} onClick={(event) => { if (disabled) event.preventDefault(); onClick?.(event); }}>{children}</a> }));

const free = { state: 'free', portalUrl: 'https://license.example.org', expiresAt: '' };
beforeEach(() => {
  vi.resetAllMocks();
  api.GetLicenseStatus.mockResolvedValue(free);
  useSettingsModal.setState({ open: false });
  void queryClient.invalidateQueries({ queryKey: ['license', 'status'] });
});

it('offers PBX setup only after the server accepts the emailed code', async () => {
  api.ActivateTrial.mockResolvedValueOnce({ ...free, state: 'invalid' })
    .mockResolvedValueOnce({ ...free, state: 'trial', expiresAt: '2031-01-08T00:00:00Z' });
  render(<LicensePanel />);
  const input = await screen.findByLabelText('체험 코드');
  fireEvent.change(input, { target: { value: 'a'.repeat(43) } });
  fireEvent.click(screen.getByRole('button', { name: '체험 시작' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('코드');
  expect(screen.queryByRole('link', { name: 'PBX 설정' })).toBeNull();
  fireEvent.change(input, { target: { value: 'b'.repeat(43) } });
  fireEvent.click(screen.getByRole('button', { name: '체험 시작' }));
  const pbxLink = await screen.findByRole('link', { name: 'PBX 설정' });
  expect(pbxLink).toHaveAttribute('href', '/settings/sip');
  useSettingsModal.setState({ open: true });
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  pbxLink.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(false);
  expect(useSettingsModal.getState().open).toBe(false);
  expect(screen.getByText(/2031/)).toBeVisible();
  expect(screen.queryByLabelText('체험 코드')).toBeNull();
});

it('distinguishes a failed lookup from a trial that actually expired', async () => {
  api.GetLicenseStatus.mockRejectedValueOnce(new Error('sensitive diagnostic')).mockResolvedValueOnce({ ...free, state: 'expired', expiresAt: '2025-01-01T01:00:00Z' });
  render(<LicensePanel />);
  expect(await screen.findByRole('alert')).not.toHaveTextContent(/sensitive|만료/);
  fireEvent.click(screen.getByRole('button', { name: '다시 확인' }));
  await waitFor(() => expect(screen.getByText('체험 종료')).toBeVisible());
  expect(screen.queryByRole('link', { name: 'PBX 설정' })).toBeNull();
});

it('does not read or install an oversized file', async () => {
  render(<LicensePanel />);
  const input = await screen.findByLabelText('라이선스 파일 가져오기');
  fireEvent.change(input, { target: { files: [new File(['x'.repeat(65537)], 'large.tfl')] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('64 KB');
  expect(api.InstallLicense).not.toHaveBeenCalled();
});

it('shares the license status query and refetches when invalidated', async () => {
  const first = render(<LicensePanel />);
  await screen.findByText('로컬 점검');
  expect(api.GetLicenseStatus).toHaveBeenCalledTimes(1);
  first.unmount();
  render(<LicensePanel />);
  await screen.findByText('로컬 점검');
  expect(api.GetLicenseStatus).toHaveBeenCalledTimes(1);
  await queryClient.invalidateQueries({ queryKey: ['license', 'status'] });
  expect(api.GetLicenseStatus).toHaveBeenCalledTimes(2);
});
