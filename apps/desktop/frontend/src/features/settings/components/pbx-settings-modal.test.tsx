import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OverlayProvider } from 'overlay-kit';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/provider';
import { useAppSettingsStore } from '../store/app-settings-store';
import { PbxSettingsModal } from './pbx-settings-modal';
import { SettingsPanel } from './settings-panel';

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
    fileHint: 'Enter paths to PEM files on this computer.',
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
    srtpRequiresTls: 'SRTP requires TLS transport.',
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
  it('returns the confirmed PBX settings', async () => {
    const onClose = vi.fn();

    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Office PBX' } });
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: '10.0.0.10' } });
    fireEvent.change(screen.getByLabelText('Port'), { target: { value: '5070' } });
    fireEvent.change(screen.getByLabelText('Expires'), { target: { value: '600' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledWith({
        name: 'Office PBX',
        host: '10.0.0.10',
        port: '5070',
        transport: 'UDP',
        registerInterval: '600',
        srtp: false,
      });
    });
  });

  it.each([
    '999.999.0.1',
    'pbx..example.test',
    '-pbx.example.test',
    'sip:pbx.example.test:5061',
  ])('blocks save when the PBX address is invalid: %s', async (host) => {
    const onClose = vi.fn();

    render(<PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('Address'), { target: { value: host } });

    await waitFor(() => {
      expect(screen.getByText('Enter a valid IPv4 address or DNS name.')).toBeInTheDocument();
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

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(expect.objectContaining({
      host: 'sip.lab.example.test',
      port: savedPort,
      transport: 'TLS',
      tlsCertFile: '/certs/listener.pem',
      tlsKeyFile: '/certs/listener.key',
      tlsCaFile: '/certs/trust.pem',
      tlsServerName: 'pbx.example.test',
      srtp: true,
    })));
  });

  it('requires both listener file paths but not a trusted CA or name override', async () => {
    const save = vi.fn();
    render(<PbxSettingsModal
      copy={copy}
      defaultValue={{ ...defaultValue, host: 'pbx.example.test', transport: 'TLS' }}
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
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      tlsCertFile: '/certs/listener.pem',
      tlsKeyFile: '/certs/listener.key',
      srtp: false,
    })));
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
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ srtp: false })));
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

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      natBindIp: '127.0.0.1',
      natSipIp: '2001:db8::12',
      natSipPort: '5080',
      natMediaIp: '198.51.100.25',
      natSymmetricRtp: true,
    })));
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

describe('NAT profile lifecycle', () => {
  afterEach(() => {
    cleanup();
    useAppSettingsStore.setState({ pbxInstances: [] });
    useAppSettingsStore.persist.clearStorage();
  });

  it('saves and reopens the NAT profile, then clears and removes it without affecting the direct PBX', async () => {
    useAppSettingsStore.getState().actions.addPbxInstance({ name: 'Direct PBX', host: '192.0.2.10' });
    render(<OverlayProvider><I18nProvider><SettingsPanel /></I18nProvider></OverlayProvider>);

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const add = within(await screen.findByRole('dialog', { name: 'Add PBX setting' }));
    const inputs = {
      [copy.nat.bindIpLabel]: '127.0.0.1',
      [copy.nat.sipIpLabel]: '192.0.2.20',
      [copy.nat.sipPortLabel]: '5090',
      [copy.nat.mediaIpLabel]: '192.0.2.21',
    };
    fireEvent.change(add.getByRole('textbox', { name: 'Name' }), { target: { value: 'Branch NAT' } });
    fireEvent.change(add.getByRole('textbox', { name: 'Address' }), { target: { value: 'pbx.example.test' } });
    for (const [label, value] of Object.entries(inputs)) {
      fireEvent.change(add.getByRole('textbox', { name: label }), { target: { value } });
    }
    fireEvent.click(add.getByRole('switch', { name: copy.nat.symmetricRtpLabel }));
    await waitFor(() => expect(add.getByRole('button', { name: 'Save' })).toBeEnabled());
    fireEvent.click(add.getByRole('button', { name: 'Save' }));

    fireEvent.doubleClick(await screen.findByRole('cell', { name: 'Branch NAT' }));
    const edit = within(await screen.findByRole('dialog', { name: 'Edit PBX setting' }));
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
    const profiles = () => JSON.parse(localStorage.getItem('teleflow-app-settings') ?? '{}').state.pbxInstances;
    const cleared = profiles()[1];
    expect(cleared.name).toBe('Branch NAT');
    expect(Object.keys(cleared).filter((key) => key.startsWith('nat'))).toEqual([]);

    fireEvent.click(row.getByRole('button', { name: 'Delete SIP instance' }));
    fireEvent.click(await screen.findByRole('button', { name: 'OK' }));
    expect(await screen.findByRole('cell', { name: 'Direct PBX' })).toBeVisible();
    expect(screen.queryByRole('cell', { name: 'Branch NAT' })).not.toBeInTheDocument();
    expect(profiles()).toEqual([expect.objectContaining({ name: 'Direct PBX' })]);
  });
});
