import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import queryClient from '@/lib/query-client';
import { chooseOption } from '@/test/choose-option';
import { MonitorAlertSettings } from './monitor-alert-settings';
import { sendMonitorAlert } from './monitor-alerts';

const api = vi.hoisted(() => ({
  GetMonitorAlertSettings: vi.fn(),
  SaveMonitorAlertSettings: vi.fn(),
  TestMonitorAlert: vi.fn(),
  SendMonitorAlert: vi.fn(),
}));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => api);
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: 'en' }) }));

beforeEach(() => {
  vi.resetAllMocks();
  api.GetMonitorAlertSettings.mockResolvedValue({ enabled: false, provider: '' });
  api.SaveMonitorAlertSettings.mockImplementation(async (enabled: boolean, provider: string) => ({ enabled, provider }));
});

it('requires opt-in, clears the secret outside query caches and sends a test only on request', async () => {
  const url = 'https://example.org/secret';
  render(<MonitorAlertSettings />);
  const input = await screen.findByLabelText('Webhook URL');
  expect(input).toHaveAttribute('type', 'password');
  expect(screen.queryByRole('button', { name: 'Send test' })).toBeNull();
  await chooseOption(screen.getByRole('combobox', { name: 'Destination' }), 'Generic HTTPS');
  fireEvent.change(input, { target: { value: url } });
  expect(api.SaveMonitorAlertSettings).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Enable alerts' }));
  const test = await screen.findByRole('button', { name: 'Send test' });
  expect(api.SaveMonitorAlertSettings).toHaveBeenCalledWith(true, 'generic', url);
  expect(screen.getByLabelText('Webhook URL')).toHaveValue('');
  expect(JSON.stringify(queryClient.getMutationCache().getAll().map(item => item.state))).not.toContain(url);
  expect(JSON.stringify(queryClient.getQueryCache().getAll().map(item => item.state))).not.toContain(url);
  expect(api.TestMonitorAlert).not.toHaveBeenCalled();
  api.TestMonitorAlert.mockRejectedValueOnce(new Error(url));
  fireEvent.click(test);
  expect(await screen.findByRole('alert')).not.toHaveTextContent('secret');
  fireEvent.click(screen.getByRole('button', { name: 'Disable and remove URL' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Send test' })).toBeNull());
  expect(api.SaveMonitorAlertSettings).toHaveBeenCalledWith(false, '', '');
});

it('does not test an old destination while editing or reveal a rejected URL', async () => {
  api.GetMonitorAlertSettings.mockResolvedValue({ enabled: true, provider: 'teams' });
  api.SaveMonitorAlertSettings.mockRejectedValueOnce(new Error('secret'));
  render(<MonitorAlertSettings />);
  const input = await screen.findByLabelText('Webhook URL');
  fireEvent.change(input, { target: { value: 'https://example.org/secret' } });
  expect(screen.getByRole('button', { name: 'Send test' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Replace URL' }));
  expect(await screen.findByRole('alert')).not.toHaveTextContent('secret');
  expect(api.TestMonitorAlert).not.toHaveBeenCalled();
});

it('passes only event fields and propagates delivery failures to the caller', async () => {
  api.SendMonitorAlert.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('delivery failed'));
  const event = { kind: 'media' as const, at: 123, details: 'private' };
  await expect(sendMonitorAlert(event)).resolves.toBeUndefined();
  expect(api.SendMonitorAlert).toHaveBeenCalledWith('media', '', 123);
  await expect(sendMonitorAlert(event)).rejects.toThrow('delivery failed');
  expect(api.SendMonitorAlert).toHaveBeenCalledTimes(2);
});
