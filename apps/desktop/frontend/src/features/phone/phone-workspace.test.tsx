import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { useAppSettingsStore, type PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { chooseOption } from '@/test/choose-option';
import { phoneScenario, usePhone } from './phone-session';
import { PhoneWorkspace } from './phone-workspace';
import { VoiceProvider } from './voice-controls';

vi.hoisted(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  });
});
afterAll(() => vi.unstubAllGlobals());

const { start, command, prepare } = vi.hoisted(() => ({ start: vi.fn(), command: vi.fn(), prepare: vi.fn() }));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  StartPhone: start, PhoneCommand: command,
}));
vi.mock('./device-audio', () => ({ prepareDeviceAudio: prepare }));
vi.mock('@tanstack/react-router', () => ({ Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a> }));

const profile: PbxInstanceSettings = { id: 'lab', name: 'Lab', transport: 'UDP', port: '5060', host: 'pbx.test', registerInterval: '300' };
const other = { ...profile, id: 'office', name: 'Office', host: 'office.test', port: '5080' };
function setup(profiles: PbxInstanceSettings[]) {
  useAppSettingsStore.setState({ pbxInstances: profiles });
  render(<QueryClientProvider client={queryClient}><I18nProvider><VoiceProvider><PhoneWorkspace /></VoiceProvider></I18nProvider></QueryClientProvider>);
}
function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}
function ready() {
  useExecutionStore.setState({ status: 'running', activeScenarioId: phoneScenario });
  usePhone.setState({ lines: { '4100': { instanceId: '4100', phase: 'ready', peer: '', sipCallId: '', error: '' } } });
}
afterEach(() => {
  usePhone.setState(usePhone.getInitialState(), true);
  useExecutionStore.getState().actions.reset();
  useAppSettingsStore.setState({ pbxInstances: [] });
  vi.resetAllMocks();
});

it('opens PBX management rather than exposing a second manual address form', () => {
  setup([]);
  expect(screen.getByRole('combobox', { name: 'PBX' })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Add PBX' })).toHaveAttribute('href', '/settings/sip');
  expect(screen.getByRole('button', { name: 'Register and call' })).toBeDisabled();
  expect(screen.queryByRole('textbox', { name: 'PBX address' })).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Destination' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Add a PBX first' })).toBeVisible();
});

it('does not send an entered password to a replacement server with the same profile ID', async () => {
  setup([profile, other]);
  const pbx = screen.getByRole('combobox', { name: 'PBX' });
  await chooseOption(pbx, /Office/);
  fill('DN 1', '4100');
  fill('Password 1', 'previous');
  act(() => useAppSettingsStore.setState({ pbxInstances: [profile, { ...other, host: 'new.test' }] }));
  expect(screen.getByLabelText('Password 1')).toHaveValue('');
  expect(screen.getByText('new.test:5080')).toBeVisible();
  act(() => useAppSettingsStore.setState({ pbxInstances: [profile] }));
  expect(screen.getByRole('button', { name: 'Register' })).toBeDisabled();
});

it('waits for registration and line readiness before checking devices, and dials only once', async () => {
  const pending = Promise.withResolvers<void>();
  start.mockReturnValueOnce(pending.promise);
  prepare.mockRejectedValueOnce(new Error('no device'));
  setup([profile]);
  fill('DN 1', '4100');
  fill('Destination', '5101');
  click('Register and call');
  await waitFor(() => expect(start).toHaveBeenCalledWith([expect.objectContaining({ extension: '4100', pbxInstanceId: 'lab', pbxHost: 'pbx.test', pbxPort: 5060 })]));
  act(ready);
  expect(prepare).not.toHaveBeenCalled();
  await act(async () => pending.resolve());
  const proceed = await screen.findByRole('button', { name: 'Continue without devices' });
  expect(command).not.toHaveBeenCalled();
  fireEvent.click(proceed);
  await waitFor(() => expect(command).toHaveBeenCalledWith('4100', 'dial', '5101'));
  act(ready);
  expect(prepare).toHaveBeenCalledOnce();
  expect(command).toHaveBeenCalledOnce();
});

it('never redials an unsuccessful registration when the operator later chooses registration only', async () => {
  start.mockRejectedValueOnce(new Error('403')).mockResolvedValueOnce(undefined);
  setup([profile]);
  fill('DN 1', '4100');
  fill('Destination', '5101');
  click('Register and call');
  await screen.findByText(/Registration failed/);
  click('Register');
  await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  act(ready);
  await screen.findByRole('button', { name: 'Call' });
  expect(prepare).not.toHaveBeenCalled();
  expect(command).not.toHaveBeenCalled();
});
