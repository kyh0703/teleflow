import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type * as WailsRuntime from '@wailsio/runtime';
import { OverlayProvider } from 'overlay-kit';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/provider';
import { pbxConnectionEn } from '../pbx-connection-messages';
import { useAppSettingsStore } from '../store/app-settings-store';
import { listenPbxProfiles } from '../store/pbx-catalog';
import { PbxSettingsModal } from './pbx-settings-modal';
import { SettingsPanel } from './settings-panel';

const { openFile, checkConnection, api } = vi.hoisted(() => ({
  openFile: vi.fn<() => Promise<string>>(),
  checkConnection: vi.fn(),
  api: {
    GetPBXProfiles: vi.fn<() => Promise<string>>(),
    SavePBXProfiles: vi.fn<(workspace: string, previous: string, profiles: string) => Promise<string>>(),
  },
}));
vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => api);
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  CheckPbxConnection: checkConnection,
}));
vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof WailsRuntime>()),
  Dialogs: { OpenFile: openFile },
}));

afterEach(() => {
  openFile.mockReset();
  checkConnection.mockReset();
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
    bindIpHint: 'Leave blank to select the local IP automatically.',
    sipIpLabel: 'Advertised SIP IP',
    sipIpHint: 'Overrides Contact and Via. Leave blank to advertise the local SIP IP.',
    sipPortLabel: 'Advertised SIP port',
    sipPortHint: 'Leave blank to advertise the local SIP port set on the start node.',
    mediaIpLabel: 'Advertised media IP',
    mediaIpHint: 'Leave blank to advertise the local media IP.',
    symmetricRtpLabel: 'Symmetric RTP',
    symmetricRtpHint: 'Off by default.',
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
  it.each([
    ['Port', '0', copy.nat.portInvalid],
    ['Port', '65536', copy.nat.portInvalid],
    ['Port', '50.60', copy.nat.portInvalid],
    ['Expires', '0', copy.connection.intervalInvalid],
    ['Expires', '-300', copy.connection.intervalInvalid],
    ['Expires', '4294967296', copy.connection.intervalInvalid],
  ])('rejects %s of %s instead of silently changing the value', async (field, invalid, reason) => {
    render(<PbxSettingsModal copy={copy} defaultValue={{ ...defaultValue, host: 'pbx.example.test' }} />);
    const input = screen.getByRole('textbox', { name: field });
    fireEvent.change(input, { target: { value: invalid } });
    await waitFor(() => expect(input).toHaveAccessibleDescription(reason));
    expect(input).toHaveValue(invalid);
    expect(input).toBeInvalid();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /OPTIONS/ })).toBeDisabled();
    expect(checkConnection).not.toHaveBeenCalled();
  });

  it('shows invalid stored TLS settings as soon as the profile opens', async () => {
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue, host: 'pbx.example.test', transport: 'TLS', tlsCertFile: '/certs/phone.pem',
    }} />);
    await waitFor(() => expect(screen.getByLabelText(copy.security.keyFileLabel)).toHaveAccessibleDescription(copy.security.filePathRequired));
    expect(screen.getByRole('button', { name: /OPTIONS/ })).toBeDisabled();
  });

  it.each([
    { transport: 'TLS', port: 5061, route: {} },
    { transport: 'WSS', port: 443, route: { wsPath: '/gateway/SIP' } },
  ] as const)('checks just the $transport endpoint and bind address without saving or registering', async ({ transport, port, route }) => {
    const onClose = vi.fn();
    checkConnection.mockResolvedValueOnce({ status: 'responded', code: 401, elapsedMs: 17 });
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue, host: ' pbx.example.test ', transport, port: '', ...route,
      tlsCertFile: ' /certs/phone.pem ', tlsKeyFile: '/certs/phone.key', tlsCaFile: '/certs/ca.pem',
      tlsServerName: ' pbx.cert.test ', natBindIp: ' 127.0.0.1 ', natSipIp: '192.0.2.10', srtp: true,
    }} onClose={onClose} />);
    const check = screen.getByRole('button', { name: /OPTIONS/ });
    await waitFor(() => expect(check).toBeEnabled());
    expect(checkConnection).not.toHaveBeenCalled();
    fireEvent.click(check);
    const status = screen.getByRole('status');
    await waitFor(() => expect(status).toHaveTextContent('SIP 401'));
    expect(status).toHaveTextContent('17 ms');
    expect(status).toHaveTextContent(/authentication required/i);
    expect(onClose).not.toHaveBeenCalled();
    expect(checkConnection.mock.calls[0][0]).toStrictEqual({
      host: 'pbx.example.test', port, transport, ...route,
      tlsCertFile: '/certs/phone.pem', tlsKeyFile: '/certs/phone.key', tlsCaFile: '/certs/ca.pem',
      tlsServerName: 'pbx.cert.test', natBindIp: '127.0.0.1',
    });
    openFile.mockResolvedValueOnce('/certs/other.pem');
    fireEvent.click(screen.getByRole('button', { name: `Browse: ${copy.security.caFileLabel}` }));
    await waitFor(() => expect(status).toHaveTextContent(/not tested/i));
  });

  it('tests WS without secure settings and invalidates the response when the path changes', async () => {
    const onClose = vi.fn();
    checkConnection.mockResolvedValueOnce({ status: 'responded', code: 200, elapsedMs: 4 });
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue, host: 'pbx.example.test', transport: 'WS', port: '8088',
      tlsServerName: 'old.example.test', tlsKeyFile: '/certs/old.key', srtp: true,
    }} onClose={onClose} />);

    const path = screen.getByRole('textbox', { name: copy.connection.wsPathLabel });
    expect(screen.getByRole('switch', { name: copy.security.srtpLabel })).toBeDisabled();
    const check = screen.getByRole('button', { name: /OPTIONS/ });
    const save = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(check).toBeEnabled());
    expect(checkConnection).not.toHaveBeenCalled();
    fireEvent.click(check);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/OPTIONS.*SIP 200/));
    expect(checkConnection.mock.calls[0][0]).toStrictEqual({ host: 'pbx.example.test', port: 8088, transport: 'WS', wsPath: '/' });

    fireEvent.change(path, { target: { value: '/ws?token=secret' } });
    await waitFor(() => expect(path).toBeInvalid());
    expect(path).toHaveAccessibleDescription(copy.connection.wsPathInvalid);
    expect(screen.getByRole('status')).toHaveTextContent(/not tested/i);
    expect(check).toBeDisabled();
    expect(save).toBeDisabled();
    fireEvent.change(path, { target: { value: '/sip/ws' } });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(onClose.mock.calls[0]?.[0].profile).toMatchObject({
      transport: 'WS', port: '8088', wsPath: '/sip/ws', srtp: false,
    }));
    expect(onClose.mock.calls[0][0].profile.tlsKeyFile).toBeUndefined();
    expect(onClose.mock.calls[0][0].check).toBeUndefined();
  });

  it('drops inactive credentials without losing the remote path or a custom port when switching WS modes', async () => {
    render(<PbxSettingsModal copy={copy} defaultValue={{
      ...defaultValue, host: 'pbx.example.test', transport: 'WSS', port: '443', wsPath: '/sip',
      tlsCertFile: '/cert.pem', tlsKeyFile: '/key.pem', tlsCaFile: '/ca.pem', tlsServerName: 'old.test', srtp: true,
    }} />);
    const transport = screen.getByRole('combobox', { name: 'Transport' });
    const port = screen.getByLabelText('Port');
    fireEvent.keyDown(transport, { key: 'w' });
    await waitFor(() => expect(port).toHaveValue('80'));
    expect(screen.queryByLabelText(copy.security.keyFileLabel)).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: copy.security.srtpLabel })).not.toBeChecked();
    fireEvent.change(port, { target: { value: '8088' } });
    fireEvent.keyDown(transport, { key: 'w' });
    await waitFor(() => expect(screen.getByLabelText(copy.security.keyFileLabel)).toHaveValue(''));
    expect(screen.getByLabelText(copy.security.caFileLabel)).toHaveValue('');
    expect(screen.getByLabelText(copy.security.serverNameLabel)).toHaveValue('');
    expect(port).toHaveValue('8088');
    expect(screen.getByLabelText(copy.connection.wsPathLabel)).toHaveValue('/sip');
    expect(screen.getByRole('button', { name: /OPTIONS/ })).toBeDisabled();
  });

  it('discards a late response when an edited destination has already been tested', async () => {
    const { promise, resolve: resolveFirst } = Promise.withResolvers<unknown>();
    checkConnection.mockReturnValueOnce(promise);
    checkConnection.mockResolvedValueOnce({ status: 'timeout', code: 0, elapsedMs: 3000 });
    render(<PbxSettingsModal copy={copy} defaultValue={{ ...defaultValue, host: 'pbx.example.test' }} />);
    const check = screen.getByRole('button', { name: /OPTIONS/ });
    await waitFor(() => expect(check).toBeEnabled());
    fireEvent.click(check);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(/checking/i);
    expect(check).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'second.example.test' } });
    await waitFor(() => expect(check).toBeEnabled());
    expect(status).toHaveTextContent(/not tested/i);
    fireEvent.click(check);
    await waitFor(() => expect(status).toHaveTextContent(/firewall/i));
    await act(async () => resolveFirst({ status: 'responded', code: 200, elapsedMs: 21 }));
    expect(status).toHaveTextContent(/no OPTIONS response/i);
    expect(status).not.toHaveTextContent('SIP 200');
  });

  it('uses the new profile when switching while a previous check is pending', async () => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    checkConnection.mockReturnValueOnce(promise);
    const { rerender } = render(<PbxSettingsModal copy={copy} defaultValue={{ ...defaultValue, host: 'first.test' }} />);
    const check = screen.getByRole('button', { name: /OPTIONS/ });
    await waitFor(() => expect(check).toBeEnabled());
    fireEvent.click(check);
    rerender(<PbxSettingsModal copy={copy} defaultValue={{ ...defaultValue, host: 'second.test', port: '5091' }} />);
    await act(async () => resolve({ status: 'responded', code: 200, elapsedMs: 40 }));
    expect(screen.getByLabelText('Address')).toHaveValue('second.test');
    expect(screen.getByRole('status')).toHaveTextContent(/not tested/i);
    checkConnection.mockResolvedValueOnce({ status: 'responded', code: 503, elapsedMs: 4 });
    fireEvent.click(screen.getByRole('button', { name: /OPTIONS/ }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/server error/i));
    expect(checkConnection).toHaveBeenLastCalledWith({ host: 'second.test', port: 5091, transport: 'UDP' });
  });

  it('offers setup after saving without sending OPTIONS or registering on submit', async () => {
    const onClose = vi.fn()
    render(<PbxSettingsModal copy={copy} defaultValue={{ ...defaultValue, host: 'pbx.example.test' }} onClose={onClose} />)
    const next = screen.getByRole('button', { name: 'Save and set up call' })
    await waitFor(() => expect(next).toBeEnabled())
    fireEvent.click(next)
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(expect.objectContaining({
      setupCall: true, profile: expect.objectContaining({ host: 'pbx.example.test' }),
    })))
    expect(checkConnection).not.toHaveBeenCalled()
  })

  it('returns the confirmed PBX settings', async () => {
    const onClose = vi.fn();

    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);

    expect(screen.queryByRole('combobox', { name: copy.connection.registrationPolicy })).toBeNull();
    expect(screen.queryByRole('combobox', { name: copy.connection.backup })).toBeNull();
    expect(screen.queryByRole('switch', { name: copy.connection.manualFailback })).toBeNull();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Office PBX' } });
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: '10.0.0.10' } });
    fireEvent.change(screen.getByLabelText('Port'), { target: { value: '5070' } });
    fireEvent.change(screen.getByLabelText('Expires'), { target: { value: '600' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(onClose.mock.calls[0]?.[0].profile).toEqual({
        name: 'Office PBX',
        host: '10.0.0.10',
        port: '5070',
        transport: 'UDP',
        registerInterval: '600',
        registrationPolicy: 'single',
        srtp: false,
      });
    });
  });

  it.each([
    '999.999.0.1',
    '0.0.0.0',
    '127.00.00.1',
    'pbx..example.test',
    '-pbx.example.test',
    'sip:pbx.example.test:5061',
  ])('blocks save when the PBX address is invalid: %s', async (host) => {
    const onClose = vi.fn();

    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('Address'), { target: { value: host } });

    await waitFor(() => {
      expect(screen.getByText('Enter a valid IPv4 address or DNS name.')).toBeInTheDocument();
      expect(screen.getByLabelText('Address')).toHaveAccessibleDescription(copy.addressValidationMessage);
      expect(screen.getByRole('button', { name: /OPTIONS/ })).toBeDisabled();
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

    fireEvent.change(screen.getByLabelText('Address'), { target: { value: '  sip.lab.example.test  ' } });
    if (port) fireEvent.change(screen.getByLabelText('Port'), { target: { value: port } });
    fireEvent.change(screen.getByLabelText(copy.security.certFileLabel), { target: { value: ' /certs/listener.pem ' } });
    fireEvent.change(screen.getByLabelText(copy.security.keyFileLabel), { target: { value: '/certs/listener.key' } });
    fireEvent.change(screen.getByLabelText(copy.security.caFileLabel), { target: { value: '/certs/trust.pem' } });
    fireEvent.change(screen.getByLabelText(copy.security.serverNameLabel), { target: { value: 'pbx.example.test' } });
    fireEvent.click(screen.getByRole('switch', { name: copy.security.srtpLabel }));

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
      srtp: true,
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
      srtp: false,
    }));
  });

  it('does not allow SRTP with UDP', async () => {
    const onClose = vi.fn();
    render(<PbxSettingsModal
      copy={copy}
      defaultValue={{ ...defaultValue, host: '127.0.0.1', srtp: true }}
      onClose={onClose}
    />);
    const srtp = screen.getByRole('switch', { name: copy.security.srtpLabel });
    expect(srtp).toBeDisabled();
    expect(srtp).not.toBeChecked();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose.mock.calls[0]?.[0].profile).toMatchObject({ srtp: false }));
  });

  it('saves normalized NAT overrides from an existing PBX profile', async () => {
    const save = vi.fn();
    render(<PbxSettingsModal
      copy={copy}
      defaultValue={{
        ...defaultValue,
        host: 'pbx.example.test',
        natBindIp: ' 127.0.0.1 ',
        natSipIp: ' 2001:0DB8:0000::12 ',
        natSipPort: ' 05080 ',
        natMediaIp: ' 198.51.100.25 ',
        natSymmetricRtp: true,
      }}
      onClose={save}
    />);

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
    [copy.nat.bindIpLabel, 'public.example.test', copy.nat.ipInvalid],
    [copy.nat.bindIpLabel, '0.0.0.0', copy.nat.ipInvalid],
    [copy.nat.sipIpLabel, '::ffff:224.0.0.1', copy.nat.ipInvalid],
    [copy.nat.sipIpLabel, '255.255.255.255', copy.nat.ipInvalid],
    [copy.nat.mediaIpLabel, 'fe80::1', copy.nat.ipInvalid],
    [copy.nat.mediaIpLabel, '2001:db8::1%en0', copy.nat.ipInvalid],
    [copy.nat.sipPortLabel, '12.5', copy.nat.portInvalid],
    [copy.nat.sipPortLabel, '65536', copy.nat.portInvalid],
  ])('blocks %s of "%s" with an explanation on that field', async (label, value, message) => {
    render(<PbxSettingsModal
      copy={copy}
      defaultValue={{ ...defaultValue, host: 'pbx.example.test', natSipIp: '192.0.2.25' }}
    />);

    const input = screen.getByRole('textbox', { name: label });
    fireEvent.change(input, { target: { value } });

    await waitFor(() => {
      expect(input).toBeInvalid();
      expect(input).toHaveAccessibleDescription(message);
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });
  });

  it('clears the advertised port error when the required SIP IP is entered', async () => {
    render(<PbxSettingsModal copy={copy} defaultValue={{ ...defaultValue, host: 'pbx.example.test' }} />);

    fireEvent.click(screen.getByRole('button', { name: copy.nat.title }));
    const sipIp = screen.getByRole('textbox', { name: copy.nat.sipIpLabel });
    const sipPort = screen.getByRole('textbox', { name: copy.nat.sipPortLabel });
    const button = screen.getByRole('button', { name: 'Save' });
    fireEvent.change(sipPort, { target: { value: '65535' } });
    await waitFor(() => {
      expect(button).toBeDisabled();
      expect(sipPort).toHaveAccessibleDescription(copy.nat.portRequiresSipIp);
    });

    fireEvent.change(sipIp, { target: { value: '192.0.2.25' } });
    await waitFor(() => {
      expect(button).toBeEnabled();
      expect(sipPort).not.toBeInvalid();
    });

    fireEvent.change(sipIp, { target: { value: '' } });
    await waitFor(() => expect(sipPort).toBeInvalid());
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

  it('informs users that local profiles are retained but inactive when the workspace was cleared', async () => {
    useAppSettingsStore.getState().actions.addPbxInstance({ name: 'Local', host: 'local.test' });
    serverProfiles = '[]';
    await openPanel();
    expect(screen.queryByRole('row')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Share local profiles' })).toBeNull();
    expect(screen.getByText(/local profiles.*not active/i)).toBeVisible();
    expect(localStorage.getItem('teleflow-app-settings')).toContain('local.test');
    expect(api.SavePBXProfiles).not.toHaveBeenCalled();
  });

  it('lets the operator retry a failed load without showing private profiles or allowing blind writes', async () => {
    useAppSettingsStore.getState().actions.addPbxInstance({ name: 'Local', host: 'local.test' });
    api.GetPBXProfiles.mockRejectedValueOnce(new Error('private server detail'));
    serverProfiles = '[]';
    await openPanel();
    expect(screen.queryByRole('row')).toBeNull();
    expect(screen.getByRole('alert')).not.toHaveTextContent('private server detail');
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })));
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
    expect(screen.queryByRole('row')).toBeNull();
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
    expect(screen.getByRole('row', { name: /Branch/ })).toHaveTextContent('updated.test');
    expect(api.SavePBXProfiles).toHaveBeenCalledTimes(1);
  });

  it('does not apply or report a profile edit rejected by the workspace', async () => {
    serverProfiles = JSON.stringify([{ id: 'office', name: 'Office', host: 'office.test', port: '5060', transport: 'UDP', registerInterval: '300' }]);
    api.SavePBXProfiles.mockRejectedValueOnce(new Error('private server detail'));
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: /Edit PBX/ }));
    const edit = within(await screen.findByRole('dialog'));
    fireEvent.change(edit.getByLabelText('Address'), { target: { value: 'replacement.test' } });
    const save = edit.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    await act(async () => fireEvent.click(save));
    expect(useAppSettingsStore.getState().pbxInstances[0].host).toBe('office.test');
    expect(screen.getByRole('alert')).not.toHaveTextContent('private server detail');
  });

  it('keeps browser-only profiles private until the user chooses to publish the list', async () => {
    useAppSettingsStore.getState().actions.addPbxInstance({ name: 'Local', host: 'private.test' });
    await openPanel();
    expect(api.SavePBXProfiles).not.toHaveBeenCalled();
    const share = screen.getByRole('button', { name: 'Share local profiles' });
    await act(async () => fireEvent.click(share));
    expect(api.SavePBXProfiles).toHaveBeenCalledWith('default', '', expect.stringContaining('private.test'));
    expect(screen.queryByRole('button', { name: 'Share local profiles' })).toBeNull();
    expect(screen.getByRole('row', { name: /Local/ })).toBeVisible();
  });

  it('reveals a newly saved profile outside the filter and puts call setup in keyboard reach without sending SIP', async () => {
    const { addPbxInstance } = useAppSettingsStore.getState().actions;
    addPbxInstance({ name: 'Local', host: '127.0.0.1' });
    addPbxInstance({ name: 'Office', host: 'office.test' });
    await openPanel();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'local' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const add = within(await screen.findByRole('dialog'));
    fireEvent.change(add.getByLabelText('Name'), { target: { value: 'Branch' } });
    fireEvent.change(add.getByLabelText('Address'), { target: { value: 'branch.test' } });
    const save = add.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    const setup = await screen.findByRole('button', { name: 'Set up call: Branch' });
    await waitFor(() => expect(setup).toHaveFocus());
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
      fireEvent.click(screen.getByRole('button', { name: 'Edit PBX: Office' }));
      return within(await screen.findByRole('dialog'));
    };
    const edit = await openEdit();
    expect(edit.queryByRole('combobox', { name: copy.connection.registrationPolicy })).toBeNull();
    expect(edit.getByRole('alert')).toHaveTextContent(/pairing/i);
    expect(edit.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(edit.getByRole('button', { name: copy.connection.saveAndSetup })).toBeDisabled();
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
    expect(await screen.findByRole('button', { name: 'Edit PBX: Renamed' })).toBeVisible();
    expect(JSON.parse(serverProfiles)).toEqual([
      { ...office, name: 'Renamed', registrationPolicy: 'single', srtp: false }, edge,
    ]);
    expect(checkConnection).not.toHaveBeenCalled();
  });

  it('asks before an endpoint change removes a link from another legacy profile', async () => {
    const edge = { ...defaultValue, id: 'edge', name: 'Edge', host: 'edge.test' };
    const office = { ...edge, id: 'office', name: 'Office', host: 'office.test', registrationPolicy: 'dual', secondaryId: 'edge' };
    serverProfiles = JSON.stringify([office, edge]);
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Edit PBX: Edge' }));
    const edit = within(await screen.findByRole('dialog'));
    const save = edit.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    expect(edit.queryByRole('alert')).toBeNull();
    fireEvent.change(edit.getByLabelText('Address'), { target: { value: 'replacement.test' } });
    expect(await edit.findByRole('alert')).toHaveTextContent('Office');
    expect(save).toBeDisabled();
    fireEvent.change(edit.getByLabelText('Address'), { target: { value: 'edge.test' } });
    await waitFor(() => expect(save).toBeEnabled());
    expect(edit.queryByRole('alert')).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(JSON.parse(serverProfiles)[0]).toEqual(office);
  });

  it('saves and reopens the NAT profile, then clears and removes it without affecting the direct PBX', async () => {
    serverProfiles = JSON.stringify([{ id: 'direct', name: 'Direct PBX', host: '192.0.2.10', port: '5060', transport: 'UDP', registerInterval: '300' }]);
    await openPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const add = within(await screen.findByRole('dialog', { name: 'Add PBX setting' }));
    fireEvent.click(add.getByRole('button', { name: copy.nat.title }));
    const inputs = {
      [copy.nat.bindIpLabel]: '127.0.0.1',
      [copy.nat.sipIpLabel]: '192.0.2.20',
      [copy.nat.sipPortLabel]: '5090',
      [copy.nat.mediaIpLabel]: '192.0.2.21',
    };
    checkConnection.mockResolvedValueOnce({ status: 'responded', code: 200, elapsedMs: 12 });
    fireEvent.change(add.getByRole('textbox', { name: 'Name' }), { target: { value: 'Branch NAT' } });
    fireEvent.change(add.getByRole('textbox', { name: 'Address' }), { target: { value: 'pbx.example.test' } });
    for (const [label, value] of Object.entries(inputs)) {
      fireEvent.change(add.getByRole('textbox', { name: label }), { target: { value } });
    }
    fireEvent.click(add.getByRole('switch', { name: copy.nat.symmetricRtpLabel }));
    await waitFor(() => expect(add.getByRole('button', { name: 'Save' })).toBeEnabled());
    fireEvent.click(add.getByRole('button', { name: /OPTIONS/ }));
    await waitFor(() => expect(add.getByRole('status')).toHaveTextContent('SIP 200'));
    fireEvent.click(add.getByRole('button', { name: 'Save' }));

    const added = await screen.findByRole('row', { name: /Branch NAT/ });
    expect(within(added).getByRole('status')).toHaveTextContent('SIP 200');
    fireEvent.click(within(added).getByRole('button', { name: /Edit PBX/ }));
    const edit = within(await screen.findByRole('dialog', { name: 'Edit PBX setting' }));
    expect(edit.getByRole('status')).toHaveTextContent('SIP 200');
    for (const [label, value] of Object.entries(inputs)) {
      const input = edit.getByRole('textbox', { name: label });
      expect(input).toHaveValue(value);
      fireEvent.change(input, { target: { value: '' } });
    }
    const symmetricRtp = edit.getByRole('switch', { name: copy.nat.symmetricRtpLabel });
    expect(symmetricRtp).toBeChecked();
    fireEvent.click(symmetricRtp);
    await waitFor(() => expect(edit.getByRole('button', { name: 'Save' })).toBeEnabled());
    fireEvent.click(edit.getByRole('button', { name: 'Save' }));

    const row = within(await screen.findByRole('row', { name: /Branch NAT/ }));
    const cleared = JSON.parse(serverProfiles)[1];
    expect(row.getByRole('status')).toHaveTextContent(/not tested/i);
    expect(cleared).not.toHaveProperty('check');
    expect(cleared.name).toBe('Branch NAT');
    expect(Object.keys(cleared).filter((key) => key.startsWith('nat'))).toEqual([]);

    fireEvent.click(row.getByRole('button', { name: 'Delete SIP instance' }));
    fireEvent.click(await screen.findByRole('button', { name: 'OK' }));
    expect(await screen.findByRole('cell', { name: 'Direct PBX' })).toBeVisible();
    expect(screen.queryByRole('cell', { name: 'Branch NAT' })).not.toBeInTheDocument();
    expect(JSON.parse(serverProfiles)).toEqual([expect.objectContaining({ name: 'Direct PBX' })]);
  });
});
