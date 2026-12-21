import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type * as WailsRuntime from '@wailsio/runtime';
import { OverlayProvider } from 'overlay-kit';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/provider';
import { pbxConnectionEn } from '../pbx-connection-messages';
import { useAppSettingsStore } from '../store/app-settings-store';
import { listenPbxProfiles } from '../store/pbx-catalog';
import { PbxSettingsModal } from './pbx-settings-modal';
import { SettingsPanel } from './settings-panel';

const { openFile, checkConnection, toastSuccess, toastError, api, device } = vi.hoisted(() => ({
  openFile: vi.fn<() => Promise<string>>(),
  checkConnection: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  device: {
    registrations: vi.fn<() => Promise<Record<string, unknown>>>(),
    register: vi.fn(),
    unregister: vi.fn(),
  },
  api: {
    GetPBXProfiles: vi.fn<() => Promise<string>>(),
    SavePBXProfiles: vi.fn<(workspace: string, previous: string, profiles: string) => Promise<string>>(),
  },
}));
vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => api);
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  CheckPbxConnection: checkConnection,
  DeviceRegistrations: device.registrations,
  StartDeviceRegistration: device.register,
  StopDeviceRegistration: device.unregister,
}));
vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof WailsRuntime>()),
  Dialogs: { OpenFile: openFile },
}));
vi.mock('sonner', () => ({
  toast: { success: toastSuccess, error: toastError },
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { getTranslations } = await import('@/lib/i18n/messages');
  return {
    I18nProvider: ({ children }: { children: React.ReactNode }) => children,
    useI18n: () => ({ locale: 'en', setLocale: () => {}, messages: getTranslations('en') }),
  };
});

beforeEach(() => {
  device.registrations.mockReset().mockResolvedValue({});
  device.register.mockReset().mockResolvedValue(undefined);
  device.unregister.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  openFile.mockReset();
  checkConnection.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
});

vi.hoisted(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  });
});

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterAll(() => vi.unstubAllGlobals());

const copy = {
  connection: pbxConnectionEn,
  legacy: {
    convert: 'Saving removes the legacy pairing and failover settings.',
    unlink: 'This change removes the link from:',
    confirm: 'Remove these settings when I save',
  },
  title: 'Add PBX setting',
  nameLabel: 'Name',
  addressLabel: 'Address',
  portLabel: 'Port',
  endpointPlaceholder: 'pbx.example.com:5060',
  transportLabel: 'Transport',
  registerIntervalLabel: 'Expires',
  addressPlaceholder: 'pbx.example.com',
  addressValidationMessage: 'Enter a valid IPv4 address or DNS name.',
  cancelLabel: 'Cancel',
  confirmLabel: 'Save',
  security: {
    title: 'TLS settings',
    fileHint: 'Choose PEM files or enter their local paths.',
    chooseFileLabel: 'Browse',
    filePickerError: 'Could not open the file picker. Enter the path manually.',
    certFileLabel: 'Listener certificate path (required)',
    keyFileLabel: 'Listener private key path (required)',
    caFileLabel: 'Trusted CA path (optional)',
    caFileHint: 'Leave blank to use the system trust store.',
    serverNameLabel: 'PBX certificate name (optional)',
    serverNameHint: 'Leave blank to verify the PBX address.',
    filePathRequired: 'Enter a PEM file path.',
    filePathInvalid: 'Enter a file path, not PEM contents.',
    srtpLabel: 'Require SRTP (SDES)',
    srtpHint: 'Calls must negotiate encrypted media when enabled.',
    srtpRequiresTls: 'SRTP requires TLS or WSS.',
  },
  nat: {
    title: 'NAT settings (optional)',
    bindIpLabel: 'Local bind IP',
    bindIpHint: '',
    sipIpLabel: 'Advertised SIP IP',
    sipIpHint: '',
    sipPortLabel: 'Advertised SIP port',
    sipPortHint: '',
    mediaIpLabel: 'Advertised media IP',
    mediaIpHint: '',
    symmetricRtpLabel: 'Symmetric RTP',
    symmetricRtpHint: '',
    ipInvalid: 'Enter a unicast IPv4 or IPv6 address.',
    portInvalid: 'Enter a whole number from 1 to 65535.',
    portRequiresSipIp: 'Enter an advertised SIP IP or clear this port.',
  },
};

const defaultValue = {
  name: 'SIP 1',
  host: '',
  port: '5060',
  transport: 'UDP' as const,
  registerInterval: '300',
};

describe('PbxSettingsModal', () => {
  it('hides NAT and symmetric RTP settings and edits the endpoint as host:port', async () => {
    const onClose = vi.fn();
    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);

    expect(screen.queryByRole('button', { name: copy.nat.title })).toBeNull();
    expect(screen.queryByText(copy.nat.symmetricRtpLabel)).toBeNull();
    expect(screen.queryByText(copy.nat.bindIpLabel)).toBeNull();

    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'pbx.example.test:5070' } });
    await waitFor(() => expect(screen.getByRole('button', { name: /Send OPTIONS/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose.mock.calls[0]?.[0].profile).toMatchObject({
      host: 'pbx.example.test', port: '5070', transport: 'UDP',
    }));
    expect(onClose.mock.calls[0][0].profile.natSymmetricRtp).toBeUndefined();
  });

  it('omits the endpoint format hint because the placeholder shows host:port', () => {
    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={vi.fn()} />);
    expect(screen.getByLabelText('Address')).toHaveAttribute('placeholder', 'pbx.example.com:5060');
    expect(screen.getByLabelText('Address')).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText(/host:port/)).toBeNull();
  });

  it('uses the protocol default when the endpoint omits the port', async () => {
    const onClose = vi.fn();
    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'pbx.example.test' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose.mock.calls[0]?.[0].profile).toMatchObject({ host: 'pbx.example.test', port: '5060' }));
  });
  it('keeps registration expiry and SRTP on the terminal, not the PBX profile', () => {
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue, host: 'pbx.example.test', transport: 'TLS',
      tlsCertFile: '/certs/listener.pem', tlsKeyFile: '/certs/listener.key',
    }} />);
    expect(screen.queryByLabelText(copy.registerIntervalLabel)).toBeNull();
    expect(screen.queryByRole('switch', { name: copy.security.srtpLabel })).toBeNull();
  });

  it.each([
    ['Address', 'pbx.example.test:0'],
    ['Address', 'pbx.example.test:65536'],
    ['Address', 'pbx.example.test:50.60'],
  ])('rejects %s of %s instead of silently changing the value', async (field, invalid) => {
    render(<PbxSettingsModal copy={copy} defaultValue={{ ...defaultValue, host: 'pbx.example.test' }} />);
    const input = screen.getByLabelText(field);
    fireEvent.change(input, { target: { value: invalid } });
    await waitFor(() => {
      expect(input).toBeInvalid();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
      expect(screen.getByRole('button', { name: /Send OPTIONS/ })).toBeDisabled();
    });
    expect(checkConnection).not.toHaveBeenCalled();
  });

  it('shows invalid stored TLS settings as soon as the profile opens', async () => {
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue, host: 'pbx.example.test', transport: 'TLS', tlsCertFile: '/certs/phone.pem',
    }} />);
    await waitFor(() => expect(screen.getByLabelText(copy.security.keyFileLabel)).toHaveAccessibleDescription(copy.security.filePathRequired));
    expect(screen.getByRole('button', { name: /Send OPTIONS/ })).toBeDisabled();
  });

  it.each([
    { transport: 'TLS', port: 5061, route: {} },
    { transport: 'WSS', port: 443, route: { wsPath: '/gateway/SIP' } },
  ] as const)('checks just the $transport endpoint and bind address as a toast without saving or registering', async ({ transport, port, route }) => {
    const onClose = vi.fn();
    checkConnection.mockResolvedValueOnce({ status: 'responded', code: 401, elapsedMs: 17 });
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue, name: 'Lab', host: ' pbx.example.test ', transport, port: '', ...route,
      tlsCertFile: ' /certs/phone.pem ', tlsKeyFile: '/certs/phone.key', tlsCaFile: '/certs/ca.pem',
      tlsServerName: ' pbx.cert.test ', natBindIp: '127.0.0.1',
    }} onClose={onClose} />);
    const check = screen.getByRole('button', { name: /Send OPTIONS/ });
    await waitFor(() => expect(check).toBeEnabled());
    expect(checkConnection).not.toHaveBeenCalled();
    fireEvent.click(check);
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0][0]).toContain('Lab');
    expect(toastError.mock.calls[0][0]).toContain('SIP 401');
    expect(toastError.mock.calls[0][0]).toContain('17 ms');
    expect(toastError.mock.calls[0][1].description).toMatch(/authentication required/i);
    expect(onClose).not.toHaveBeenCalled();
    expect(checkConnection.mock.calls[0][0]).toStrictEqual({
      host: 'pbx.example.test', port, transport, ...route,
      tlsCertFile: '/certs/phone.pem', tlsKeyFile: '/certs/phone.key', tlsCaFile: '/certs/ca.pem',
      tlsServerName: 'pbx.cert.test', natBindIp: '127.0.0.1',
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('reports a successful OPTIONS response as a success toast', async () => {
    checkConnection.mockResolvedValueOnce({ status: 'responded', code: 200, elapsedMs: 4 });
    render(<PbxSettingsModal copy={copy} defaultValue={{ ...defaultValue, name: 'Office', host: 'pbx.example.test' }} />);
    const check = screen.getByRole('button', { name: /Send OPTIONS/ });
    await waitFor(() => expect(check).toBeEnabled());
    fireEvent.click(check);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(toastSuccess.mock.calls[0][0]).toContain('Office');
    expect(toastSuccess.mock.calls[0][0]).toContain('SIP 200');
    expect(toastError).not.toHaveBeenCalled();
  });

  it('tests WS without secure settings and drops the check button when the path changes', async () => {
    const onClose = vi.fn();
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue, host: 'pbx.example.test', transport: 'WS', port: '8088',
      tlsServerName: 'old.example.test', tlsKeyFile: '/certs/old.key',
    }} onClose={onClose} />);

    const path = screen.getByLabelText(copy.connection.wsPathLabel);
    const check = screen.getByRole('button', { name: /Send OPTIONS/ });
    const save = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(check).toBeEnabled());
    fireEvent.change(path, { target: { value: '/ws?token=secret' } });
    await waitFor(() => expect(path).toBeInvalid());
    expect(path).toHaveAccessibleDescription(copy.connection.wsPathInvalid);
    expect(check).toBeDisabled();
    expect(save).toBeDisabled();
    fireEvent.change(path, { target: { value: '/sip/ws' } });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(onClose.mock.calls[0]?.[0].profile).toMatchObject({
      transport: 'WS', port: '8088', wsPath: '/sip/ws',
    }));
    expect(onClose.mock.calls[0][0].profile.tlsKeyFile).toBeUndefined();
  });

  it('drops inactive credentials and adjusts the endpoint port when switching WS modes', async () => {
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue, host: 'pbx.example.test', transport: 'WSS', port: '443', wsPath: '/sip',
      tlsCertFile: '/cert.pem', tlsKeyFile: '/key.pem', tlsCaFile: '/ca.pem', tlsServerName: 'old.test',
    }} />);
    const transport = screen.getByRole('combobox', { name: 'Transport' });
    const address = screen.getByLabelText('Address');
    fireEvent.keyDown(transport, { key: 'w' });
    await waitFor(() => expect(address).toHaveValue('pbx.example.test:80'));
    expect(screen.queryByLabelText(copy.security.keyFileLabel)).not.toBeInTheDocument();
    fireEvent.change(address, { target: { value: 'pbx.example.test:8088' } });
    fireEvent.keyDown(transport, { key: 'w' });
    await waitFor(() => expect(screen.getByLabelText(copy.security.keyFileLabel)).toHaveValue(''));
    expect(screen.getByLabelText(copy.security.caFileLabel)).toHaveValue('');
    expect(screen.getByLabelText(copy.security.serverNameLabel)).toHaveValue('');
    expect(address).toHaveValue('pbx.example.test:8088');
    expect(screen.getByLabelText(copy.connection.wsPathLabel)).toHaveValue('/sip');
  });

  it('places device registration and OPTIONS check inside the saved PBX detail modal', async () => {
    device.registrations.mockResolvedValue({});
    const onClose = vi.fn();
    render(<PbxSettingsModal copy={copy} profileId="office" defaultValue={{
      ...defaultValue, name: 'Office', host: 'pbx.example.test',
    }} onClose={onClose} />);
    expect(screen.getByRole('status', { name: 'REGISTER' })).toHaveTextContent('300 s');
    expect(screen.getByRole('status', { name: 'MONITORING' })).toHaveTextContent('Off');
    await waitFor(() => expect(screen.getByRole('button', { name: /Send OPTIONS/ })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Register' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Device ID'), { target: { value: 'trunk-1' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Register' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(device.register).toHaveBeenCalledWith('office', expect.objectContaining({
      deviceId: 'trunk-1', interval: 300, authId: '', password: '',
    })));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('streams new REGISTER messages into an open log modal without reopening', async () => {
    const log = (message: string) => ({ time: '10:00:00Z', direction: 'recv', code: 200, message });
    device.registrations.mockResolvedValue({
      office: { deviceId: 'trunk-1', phase: 'registered', interval: 300, code: 200, error: '', logs: [log('REGISTER refresh 1')] },
    });
    render(<OverlayProvider><PbxSettingsModal copy={copy} profileId="office" defaultValue={{
      ...defaultValue, name: 'Office', host: 'pbx.example.test',
    }} /></OverlayProvider>);
    const openLogs = await screen.findByRole('button', { name: 'REGISTER SIP logs' });
    fireEvent.click(openLogs);
    const logDialog = within(await screen.findByRole('dialog'));
    expect(await logDialog.findByText('REGISTER refresh 1')).toBeVisible();
    device.registrations.mockResolvedValue({
      office: { deviceId: 'trunk-1', phase: 'registered', interval: 300, code: 200, error: '', logs: [
        log('REGISTER refresh 1'), log('REGISTER refresh 2'),
      ] },
    });
    expect(await logDialog.findByText('REGISTER refresh 2', {}, { timeout: 3000 })).toBeVisible();
  });

  it('blocks device registration until endpoint changes are saved', async () => {
    device.registrations.mockResolvedValue({});
    const onClose = vi.fn();
    render(<PbxSettingsModal copy={copy} profileId="office" defaultValue={{
      ...defaultValue, name: 'Office', host: 'pbx.example.test',
    }} onClose={onClose} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Register' })).toBeDisabled());
    fireEvent.change(screen.getByLabelText('Device ID'), { target: { value: 'trunk-1' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Register' })).toBeEnabled());

    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'new.example.test' } });
    expect(await screen.findByText('Save PBX settings before registering this device. Registration uses the saved endpoint.')).toBeInTheDocument();
    expect(screen.getByLabelText('Device ID')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Register' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    fireEvent.keyDown(screen.getByLabelText('Device ID'), { key: 'Enter' });
    expect(device.register).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'pbx.example.test' } });
    await waitFor(() => expect(screen.queryByText(/Save PBX settings before registering/)).toBeNull());
    expect(screen.getByRole('button', { name: 'Register' })).toBeEnabled();
  });

  it('locks save while a registration or unregister request is pending', async () => {
    device.registrations.mockResolvedValue({
      office: { deviceId: 'trunk-1', phase: 'registered', interval: 300, code: 200, error: '', logs: [] },
    });
    const pending = Promise.withResolvers<void>();
    device.unregister.mockReturnValueOnce(pending.promise);
    render(<PbxSettingsModal copy={copy} profileId="office" defaultValue={{
      ...defaultValue, name: 'Office', host: 'pbx.example.test',
    }} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Unregister' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Unregister' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
    expect(screen.getByLabelText('Name')).toBeDisabled();
    pending.resolve();
  });

  it('locks PBX edits and save while the device is registered and unlocks after unregistering', async () => {
    device.registrations.mockResolvedValue({
      office: { deviceId: 'trunk-1', phase: 'registered', interval: 300, code: 200, error: '', logs: [] },
    });
    const onClose = vi.fn();
    render(<PbxSettingsModal copy={copy} profileId="office" defaultValue={{
      ...defaultValue, name: 'Office', host: 'pbx.example.test',
    }} onClose={onClose} />);
    await waitFor(() => expect(screen.getByText('Unregister the device before changing PBX settings.')).toBeInTheDocument());
    expect(screen.getByLabelText('Name')).toBeDisabled();
    expect(screen.getByLabelText('Address')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Send OPTIONS/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Register' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Unregister' }));
    await waitFor(() => expect(device.unregister).toHaveBeenCalledWith('office'));
  });

  it('returns the confirmed PBX settings', async () => {
    const onClose = vi.fn();
    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Office PBX' } });
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: '10.0.0.10:5070' } });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose.mock.calls[0]?.[0].profile).toEqual({
      name: 'Office PBX',
      host: '10.0.0.10',
      port: '5070',
      transport: 'UDP',
      registerInterval: '300',
      registrationPolicy: 'single',
    }));
  });

  it('preserves legacy NAT settings when saving an existing profile', async () => {
    const save = vi.fn();
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue,
      host: 'pbx.example.test',
      natBindIp: ' 127.0.0.1 ',
      natSipIp: ' 2001:0DB8:0000::12 ',
      natSipPort: ' 05080 ',
      natMediaIp: ' 198.51.100.25 ',
      natSymmetricRtp: true,
    }} onClose={save} />);

    const button = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

    await waitFor(() => expect(save.mock.calls[0]?.[0].profile).toMatchObject({
      natBindIp: '127.0.0.1',
      natSipIp: '2001:db8::12',
      natSipPort: '5080',
      natMediaIp: '198.51.100.25',
      natSymmetricRtp: true,
    }));
  });

  it.each([
    '999.999.0.1',
    '0.0.0.0',
    '127.00.00.1',
    'pbx..example.test',
    '-pbx.example.test',
    'sip:pbx.example.test:5061',
    ':5060',
  ])('blocks save when the PBX address is invalid: %s', async (endpoint) => {
    const onClose = vi.fn();
    render(<PbxSettingsModal copy={copy} defaultValue={{ ...defaultValue, host: 'pbx.example.test' }} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: endpoint } });
    await waitFor(() => {
      expect(screen.getByLabelText('Address')).toHaveAccessibleDescription(copy.addressValidationMessage);
      expect(screen.getByRole('button', { name: /Send OPTIONS/ })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('blocks save when the address is empty', async () => {
    const onClose = vi.fn();
    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ['', '5061'],
    ['5060', '5060'],
  ])('saves a TLS hostname and security options with an entered port of "%s"', async (port, savedPort) => {
    const onClose = vi.fn();
    render(<PbxSettingsModal copy={copy} defaultValue={{ ...defaultValue, port: '', transport: 'TLS' }} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('Address'), { target: { value: `sip.lab.example.test${port ? `:${port}` : ''}` } });
    fireEvent.change(screen.getByLabelText(copy.security.certFileLabel), { target: { value: ' /certs/listener.pem ' } });
    fireEvent.change(screen.getByLabelText(copy.security.keyFileLabel), { target: { value: '/certs/listener.key' } });
    fireEvent.change(screen.getByLabelText(copy.security.caFileLabel), { target: { value: '/certs/trust.pem' } });
    fireEvent.change(screen.getByLabelText(copy.security.serverNameLabel), { target: { value: 'pbx.example.test' } });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose.mock.calls[0]?.[0].profile).toMatchObject({
      host: 'sip.lab.example.test',
      port: savedPort,
      transport: 'TLS',
      tlsCertFile: '/certs/listener.pem',
      tlsKeyFile: '/certs/listener.key',
      tlsCaFile: '/certs/trust.pem',
      tlsServerName: 'pbx.example.test',
    }));
  });

  it('saves the selected listener certificate, private key, and CA as paths', async () => {
    const save = vi.fn();
    render(<PbxSettingsModal
      copy={copy}
      defaultValue={{ ...defaultValue, host: 'pbx.example.test', transport: 'TLS' }}
      onClose={save}
    />);

    const paths = ['/certs/Listener Certificate.pem', '/certs/listener.key', '/certs/pbx-ca.pem'];
    for (const [index, label] of [copy.security.certFileLabel, copy.security.keyFileLabel, copy.security.caFileLabel].entries()) {
      openFile.mockResolvedValueOnce(paths[index]);
      fireEvent.click(screen.getByRole('button', { name: `${copy.security.chooseFileLabel}: ${label}` }));
      await waitFor(() => expect(screen.getByLabelText(label)).toHaveValue(paths[index]));
    }
    const button = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(save.mock.calls[0]?.[0].profile).toMatchObject({
      tlsCertFile: paths[0],
      tlsKeyFile: paths[1],
      tlsCaFile: paths[2],
    }));
  });

  it('leaves a configured path intact on cancel or failure and accepts a manual correction', async () => {
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue, host: 'pbx.example.test', transport: 'TLS',
      tlsCertFile: '/certs/listener.pem', tlsKeyFile: '/certs/listener.key', tlsCaFile: '/certs/old-ca.pem',
    }} />);

    const ca = screen.getByLabelText(copy.security.caFileLabel);
    const browse = screen.getByRole('button', { name: `${copy.security.chooseFileLabel}: ${copy.security.caFileLabel}` });
    const save = screen.getByRole('button', { name: 'Save' });

    let resolveSelection!: (path: string) => void;
    openFile.mockReturnValueOnce(new Promise((resolve) => { resolveSelection = resolve; }));
    fireEvent.click(browse);
    expect(browse).toBeDisabled();
    expect(save).toBeDisabled();
    resolveSelection('');
    await waitFor(() => expect(save).toBeEnabled());
    expect(ca).toHaveValue('/certs/old-ca.pem');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    openFile.mockRejectedValueOnce(new Error('Native dialog unavailable'));
    fireEvent.click(browse);
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.security.filePickerError);
    expect(ca).toHaveValue('/certs/old-ca.pem');
    fireEvent.change(ca, { target: { value: '/certs/new-ca.pem' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(ca).toHaveValue('/certs/new-ca.pem');
  });

  it.each(['TLS', 'WSS'] as const)('requires both %s listener file paths but not a trusted CA or name override', async (transport) => {
    const save = vi.fn();
    render(<PbxSettingsModal
      copy={copy}
      defaultValue={{ ...defaultValue, host: 'pbx.example.test', transport }}
      onClose={save}
    />);

    const cert = screen.getByLabelText(copy.security.certFileLabel);
    const key = screen.getByLabelText(copy.security.keyFileLabel);
    const button = screen.getByRole('button', { name: 'Save' });
    fireEvent.change(cert, { target: { value: '/certs/listener.pem' } });
    expect(button).toBeDisabled();

    fireEvent.change(key, { target: { value: '-----BEGIN PRIVATE KEY-----' } });
    expect(await screen.findByText(copy.security.filePathInvalid)).toBeInTheDocument();
    expect(button).toBeDisabled();

    fireEvent.change(key, { target: { value: '/certs/listener.key' } });
    await waitFor(() => expect(button).toBeEnabled());

    fireEvent.change(cert, { target: { value: '' } });
    await waitFor(() => expect(button).toBeDisabled());

    fireEvent.change(cert, { target: { value: '/certs/listener.pem' } });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(save.mock.calls[0]?.[0].profile).toMatchObject({
      tlsCertFile: '/certs/listener.pem',
      tlsKeyFile: '/certs/listener.key',
    }));
  });

  it('saves the restored profile registration default without exposing it', async () => {
    const onClose = vi.fn();
    render(<PbxSettingsModal
      copy={copy}
      defaultValue={{ ...defaultValue, host: '127.0.0.1', registerInterval: '600' }}
      onClose={onClose}
    />);
    expect(screen.queryByLabelText(copy.registerIntervalLabel)).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose.mock.calls[0]?.[0].profile).toMatchObject({ registerInterval: '600' }));
  });
});

describe('Workspace PBX profile lifecycle', () => {
  let stopListening: () => void;
  let serverProfiles = '';

  async function openPanel() {
    api.GetPBXProfiles.mockImplementation(async () => serverProfiles);
    api.SavePBXProfiles.mockImplementation(async (_, previous, profiles) => {
      if (previous !== serverProfiles) throw new Error('PBX profiles changed');
      serverProfiles = profiles;
      return serverProfiles;
    });
    await act(async () => { stopListening = listenPbxProfiles('default'); });
    render(<OverlayProvider><I18nProvider><SettingsPanel /></I18nProvider></OverlayProvider>);
    if (screen.queryByRole('list')) {
      await waitFor(() => expect(screen.getAllByRole('button', { name: 'Delete SIP instance' })[0]).toBeEnabled());
    }
  }

  afterEach(() => {
    cleanup();
    stopListening();
    serverProfiles = '';
    api.GetPBXProfiles.mockReset();
    api.SavePBXProfiles.mockReset();
    useAppSettingsStore.setState({ pbxInstances: [], pbxCatalog: undefined });
    useAppSettingsStore.persist.clearStorage();
  });

  it('lets the operator retry a failed load without showing private profiles or allowing blind writes', async () => {
    api.GetPBXProfiles.mockRejectedValueOnce(new Error('private server detail'));
    serverProfiles = '[]';
    await openPanel();
    expect(screen.queryByRole('listitem')).toBeNull();
    expect(screen.getByRole('alert')).not.toHaveTextContent('private server detail');
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })));
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('shows a conflict instead of deleting a profile changed by another browser', async () => {
    const profile = { id: 'branch', name: 'Branch', host: 'branch.test', port: '5060', transport: 'UDP', registerInterval: '300' };
    serverProfiles = JSON.stringify([profile]);
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Delete SIP instance' }));
    serverProfiles = JSON.stringify([{ ...profile, host: 'updated.test' }]);
    const confirm = await screen.findByRole('button', { name: 'OK' });
    await act(async () => fireEvent.click(confirm));
    expect(screen.getByRole('alert')).toHaveTextContent(/changed/i);
    expect(screen.getByRole('listitem', { name: /Branch/ })).toHaveTextContent('updated.test');
    expect(api.SavePBXProfiles).toHaveBeenCalledTimes(1);
  });

  it('does not apply or report a profile edit rejected by the workspace', async () => {
    serverProfiles = JSON.stringify([{ id: 'office', name: 'Office', host: 'office.test', port: '5060', transport: 'UDP', registerInterval: '300' }]);
    api.SavePBXProfiles.mockRejectedValueOnce(new Error('private server detail'));
    await openPanel();
    fireEvent.click(screen.getByRole('listitem', { name: 'Office' }));
    const edit = within(await screen.findByRole('dialog'));
    fireEvent.change(edit.getByLabelText('Address'), { target: { value: 'replacement.test' } });
    const save = edit.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    await act(async () => fireEvent.click(save));
    expect(useAppSettingsStore.getState().pbxInstances[0].host).toBe('office.test');
    expect(screen.getByRole('alert')).not.toHaveTextContent('private server detail');
  });

  it('reveals a newly saved profile outside the filter and keeps it in keyboard reach without sending SIP', async () => {
    serverProfiles = JSON.stringify([
      { id: 'l1', name: 'Local', host: '127.0.0.1', port: '5060', transport: 'UDP', registerInterval: '300' },
      { id: 'o1', name: 'Office', host: 'office.test', port: '5060', transport: 'UDP', registerInterval: '300' },
    ]);
    await openPanel();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'local' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const add = within(await screen.findByRole('dialog'));
    fireEvent.change(add.getByLabelText('Name'), { target: { value: 'Branch' } });
    fireEvent.change(add.getByLabelText('Address'), { target: { value: 'branch.test' } });
    const save = add.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    const profile = await screen.findByRole('listitem', { name: 'Branch' });
    await waitFor(() => expect(profile).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(checkConnection).not.toHaveBeenCalled();
  });

  it.each([
    { registrationPolicy: 'dual', secondaryId: 'edge', manualFailback: true },
    { registrationPolicy: 'standby', secondaryId: 'retired' },
    { secondaryId: 'edge', manualFailback: true },
  ])('requires confirmation before converting legacy settings %j to a single endpoint', async legacy => {
    const office = { ...defaultValue, id: 'office', name: 'Office', host: 'office.test', natBindIp: '192.0.2.3' };
    const edge = { ...office, id: 'edge', name: 'Edge', host: 'edge.test' };
    const saved = JSON.stringify([{ ...office, ...legacy }, edge]);
    serverProfiles = saved;
    await openPanel();
    const openEdit = async () => {
      fireEvent.click(screen.getByRole('listitem', { name: 'Office' }));
      return within(await screen.findByRole('dialog'));
    };
    const edit = await openEdit();
    await waitFor(() => expect(edit.getByRole('button', { name: /Send OPTIONS/ })).toBeEnabled());
    expect(edit.queryByRole('combobox', { name: copy.connection.registrationPolicy })).toBeNull();
    expect(edit.getByRole('alert')).toHaveTextContent(/pairing/i);
    expect(edit.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(edit.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(serverProfiles).toBe(saved);
    expect(api.SavePBXProfiles).not.toHaveBeenCalled();

    const reopened = await openEdit();
    fireEvent.change(reopened.getByLabelText('Name'), { target: { value: 'Renamed' } });
    fireEvent.click(reopened.getByRole('checkbox', { name: /remove/i }));
    const save = reopened.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    expect(await screen.findByRole('listitem', { name: 'Renamed' })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(JSON.parse(serverProfiles)).toEqual([
      { ...office, name: 'Renamed', registrationPolicy: 'single' }, edge,
    ]);
    expect(checkConnection).not.toHaveBeenCalled();
  });

  it('asks before an endpoint change removes a link from another legacy profile', async () => {
    const edge = { ...defaultValue, id: 'edge', name: 'Edge', host: 'edge.test' };
    const office = { ...edge, id: 'office', name: 'Office', host: 'office.test', registrationPolicy: 'dual', secondaryId: 'edge' };
    serverProfiles = JSON.stringify([office, edge]);
    await openPanel();
    fireEvent.click(screen.getByRole('listitem', { name: 'Edge' }));
    const edit = within(await screen.findByRole('dialog'));
    const save = edit.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    expect(edit.queryByRole('alert')).toBeNull();
    fireEvent.change(edit.getByLabelText('Address'), { target: { value: 'replacement.test' } });
    const changed = await waitFor(() => {
      const alert = edit.getByRole('alert');
      expect(alert).toHaveTextContent('Office');
      return alert;
    });
    expect(changed).toHaveTextContent('Office');
    expect(save).toBeDisabled();
    fireEvent.change(edit.getByLabelText('Address'), { target: { value: 'edge.test' } });
    await waitFor(() => expect(save).toBeEnabled());
    expect(edit.queryByRole('alert')).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(JSON.parse(serverProfiles)[0]).toEqual(office));
  });

  it('never saves device secrets with the shared profile or reuses them for a changed endpoint', async () => {
    serverProfiles = JSON.stringify([{ id: 'office', name: 'Office', host: 'office.test', port: '5060', transport: 'UDP', registerInterval: '300' }]);
    await openPanel();
    const writes = vi.spyOn(localStorage, 'setItem');
    try {
      fireEvent.click(screen.getByRole('listitem', { name: 'Office' }));
      const edit = within(await screen.findByRole('dialog'));
      fireEvent.change(edit.getByLabelText('Device ID'), { target: { value: 'trunk-user' } });
      fireEvent.change(edit.getByLabelText('Auth password'), { target: { value: 'private-password' } });
      fireEvent.change(edit.getByLabelText('Address'), { target: { value: 'replacement.test' } });
      const save = edit.getByRole('button', { name: 'Save' });
      await waitFor(() => expect(save).toBeEnabled());
      fireEvent.click(save);
      await screen.findByText('replacement.test');
      expect(serverProfiles).not.toMatch(/trunk-user|private-password/);
      expect(JSON.stringify(writes.mock.calls)).not.toMatch(/trunk-user|private-password/);
      expect(screen.queryByDisplayValue('private-password')).toBeNull();
      expect(screen.queryByDisplayValue('trunk-user')).toBeNull();
    } finally {
      writes.mockRestore();
    }
  });

  it('keeps monitoring out of the shared PBX profile', async () => {
    serverProfiles = JSON.stringify([{ id: 'office', name: 'Office', host: 'office.test', port: '5060', transport: 'UDP', registerInterval: '300' }]);
    await openPanel();
    const card = within(screen.getByRole('listitem', { name: 'Office' }));
    expect(card.queryByRole('switch', { name: /monitoring|모니터링/i })).toBeNull();
    expect(card.getByRole('status', { name: 'REGISTER' })).toHaveTextContent('300 s');
    fireEvent.click(screen.getByRole('listitem', { name: 'Office' }));
    const detail = within(await screen.findByRole('dialog'));
    expect(detail.getByRole('heading', { name: 'Device registration' })).toBeVisible();
    expect(detail.queryByRole('switch', { name: /monitoring|모니터링/i })).toBeNull();
  });
});
