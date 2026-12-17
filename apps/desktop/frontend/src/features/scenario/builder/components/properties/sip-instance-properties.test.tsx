// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getTranslations } from '@/lib/i18n/messages';
import { chooseOption } from '@/test/choose-option';
import { SipInstanceProperties } from './sip-instance-properties';

const state = {
  sipInstances: [
    {
      id: 'pbx-1',
      name: 'HQ SIP',
      host: 'pbx.example.com',
      port: '5070',
      transport: 'udp',
    },
  ],
};

vi.mock('@/features/settings/store/app-settings-store', () => ({
  usePbxInstances: () => state.sipInstances,
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: 'en', messages: getTranslations('en') }),
}));

describe('SipInstanceProperties', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps a cleared handset number in server mode without enabling PBX registration', () => {
    const node = {
      id: 'server', type: 'phone' as const, position: { x: 0, y: 0 },
      data: {
        label: 'WebSocket · 100', dn: '100', wsPeerDn: '200', register: false, color: '#000',
        useCustomLocalEndpoint: true, localIp: '127.0.0.1', localPort: '8080', pbxTransport: 'WS', wsPath: '/sip',
        codecs: ['PCMU'],
      },
    };
    const onUpdate = vi.fn();
    const { rerender } = render(<SipInstanceProperties node={node} onUpdate={onUpdate} />);
    fireEvent.change(screen.getByLabelText('Handset number'), { target: { value: '' } });
    const data = { ...node.data, ...onUpdate.mock.lastCall?.[0] };
    expect(data).toMatchObject({ wsPeerDn: '', register: false });
    rerender(<SipInstanceProperties node={{ ...node, data }} onUpdate={onUpdate} />);
    expect(screen.getByLabelText('Handset number')).toBeInvalid();
    expect(screen.queryByLabelText(/Registrar|Assignment mode|Use authentication/)).toBeNull();
    expect(screen.getByText('ws://127.0.0.1:8080/sip')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Local port'), { target: { value: '9100' } });
    expect({ ...data, ...onUpdate.mock.lastCall?.[0] }).toMatchObject({
      register: false, useCustomLocalEndpoint: true, localIp: '127.0.0.1', localPort: '9100',
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Browser SDP/ }));
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ wsWebRTC: true }));
  });

  it.each(['WSS', 'wss'])('drops keys but keeps a custom listener port when switching a saved %s server to WS', async (pbxTransport) => {
    const data = {
      label: 'WebSocket · 101', dn: '101', wsPeerDn: '202', wsWebRTC: true, register: false, color: '#000',
      useCustomLocalEndpoint: true, localIp: '127.0.0.1', localPort: '9443', pbxTransport, wsPath: '/edge',
      codecs: ['PCMU'], tlsCertFile: '/cert.pem', tlsKeyFile: '/key.pem',
    };
    const onUpdate = vi.fn();
    render(<SipInstanceProperties node={{
      id: 'server', type: 'phone', position: { x: 0, y: 0 }, data,
    }} onUpdate={onUpdate} />);
    expect(screen.getByText('wss://127.0.0.1:9443/edge')).toBeVisible();
    expect(screen.getByRole('checkbox', { name: /Browser SDP/ })).toBeChecked();
    expect(screen.getByLabelText(/private key/)).toHaveValue('/key.pem');
    await chooseOption(screen.getByRole('combobox', { name: 'Transport' }), 'WS');
    expect({ ...data, ...onUpdate.mock.lastCall?.[0] }).toEqual({
      ...data, pbxTransport: 'WS', tlsCertFile: undefined, tlsKeyFile: undefined,
    });
  });

  it('requires explicit approval for a changed single server without copying credentials', () => {
    const previous = state.sipInstances;
    state.sipInstances = [{ ...previous[0], transport: 'UDP' }];
    try {
      const onUpdate = vi.fn();
      render(<SipInstanceProperties node={{
        id: 'line', type: 'phone', position: { x: 0, y: 0 },
        data: { label: '4100', dn: '4100', color: '#000', register: true, registerAuth: true,
          authPassword: 'private', pbxInstanceId: 'pbx-1', pbxHost: 'previous.example.com', pbxPort: '5070' },
      }} onUpdate={onUpdate} />);
      expect(screen.getByRole('alert')).toHaveTextContent(/credentials/);
      expect(onUpdate).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /Authorize this PBX.*pbx.example.com:5070/ }));
      expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ pbxHost: 'pbx.example.com', pbxPort: '5070' }));
      expect(onUpdate.mock.lastCall?.[0]).not.toHaveProperty('authPassword');
    } finally {
      state.sipInstances = previous;
    }
  });

  it('lets the operator explicitly authorize a new backup for an authenticated phone', () => {
    const previous = state.sipInstances;
    const profile = { ...previous[0], transport: 'UDP', registerInterval: '300' };
    const primary = { ...profile, registrationPolicy: 'standby', secondaryId: 'backup' };
    state.sipInstances = [primary, { ...profile, id: 'backup', host: 'secondary.test' }];
    try {
      const onUpdate = vi.fn();
      const data = {
        label: '1000', dn: '1000', register: true, color: '#000', registerAuth: true, authPassword: 'secret',
        pbxInstanceId: 'pbx-1', pbxHost: 'pbx.example.com', pbxPort: '5070',
      };
      render(<SipInstanceProperties node={{
        id: 'phone', type: 'phone', position: { x: 0, y: 0 }, data,
      }} onUpdate={onUpdate} />);
      expect(screen.getByText(/secondary\.test:5070/)).toBeVisible();
      expect(screen.getByRole('switch', { name: 'Use authentication' })).toBeChecked();
      expect(screen.getByRole('alert')).toHaveTextContent(/credentials/i);
      expect(onUpdate).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /authorize both PBXs/i }));
      expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
        registrationPolicy: 'standby', pbxHost: 'pbx.example.com', secondaryHost: 'secondary.test', secondaryPort: 5070,
      }));
    } finally {
      state.sipInstances = previous;
    }
  });

  it('shows the remote WebSocket path and effective port of a standalone snapshot', () => {
    render(<SipInstanceProperties node={{
      id: 'phone', type: 'phone', position: { x: 0, y: 0 },
      data: {
        label: '1000', dn: '1000', register: true, color: '#000',
        pbxTransport: 'WSS', pbxHost: 'pbx.example.test', wsPath: '/sip/edge',
      },
    }} onUpdate={vi.fn()} />);
    expect(screen.getByText('pbx.example.test:443/sip/edge · WSS')).toBeVisible();
  });

  it('uses a non-numeric placeholder for empty Number input', () => {
    render(
      <SipInstanceProperties
        node={{
          id: 'sip-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: {
            label: '',
            dn: '',
            register: false,
          },
        } as any}
        onUpdate={vi.fn()}
      />
    );

    expect(screen.getByLabelText('DN')).toHaveAttribute('placeholder', 'Enter DN');
    expect(screen.queryByPlaceholderText('4300')).not.toBeInTheDocument();
  });

  it('removes the Phone register toggle and keeps auth controls available', () => {
    render(
      <SipInstanceProperties
        node={{
          id: 'sip-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: {
            label: '4300',
            dn: '4300',
            register: false,
          },
        } as any}
        onUpdate={vi.fn()}
      />
    );

    expect(screen.queryByLabelText('Register')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Use authentication')).toBeInTheDocument();
    expect(screen.queryByLabelText('Auth ID')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Auth password')).not.toBeInTheDocument();
  });

  it('updates register auth fields when auth is enabled', () => {
    const onUpdate = vi.fn();

    render(
      <SipInstanceProperties
        node={{
          id: 'sip-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: {
            label: '4300',
            dn: '4300',
            register: true,
            registerAuth: true,
            authId: 'alice',
            authPassword: 'secret',
          },
        } as any}
        onUpdate={onUpdate}
      />
    );

    expect(screen.getByRole('heading', { name: 'DN Settings' })).toBeInTheDocument();
    expect(screen.queryByText('Set the number and register behavior for this start point.')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Port Settings' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'PBX Settings' })).toBeInTheDocument();
    expect(screen.queryByText('This SIP uses the selected SIP settings when the chain runs.')).not.toBeInTheDocument();
    expect(screen.getByText('Codec Priority')).toBeInTheDocument();
    expect(screen.getByLabelText('Assignment mode')).toBeInTheDocument();
    expect(screen.getByLabelText('Registrar')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Auth ID'), { target: { value: 'bob' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ authId: 'bob', register: true });

    fireEvent.change(screen.getByLabelText('Auth password'), { target: { value: 'next-secret' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ authPassword: 'next-secret', register: true });
  });

  it('defaults port assignment to auto and hides the port field', () => {
    render(
      <SipInstanceProperties
        node={{
          id: 'sip-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: {
            label: '4300',
            dn: '4300',
            register: false,
          },
        } as any}
        onUpdate={vi.fn()}
      />
    );

    expect(screen.getByLabelText('Assignment mode')).toHaveTextContent('Auto');
    expect(screen.queryByLabelText('Port')).not.toBeInTheDocument();
  });

  it('shows only the port field when manual assignment is enabled', () => {
    const onUpdate = vi.fn();

    render(
      <SipInstanceProperties
        node={{
          id: 'sip-1',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: {
            label: '4300',
            dn: '4300',
            register: false,
            useCustomLocalEndpoint: true,
            localIp: '100.100.108.141',
            localPort: '8100',
          },
        } as any}
        onUpdate={onUpdate}
      />
    );

    expect(screen.queryByLabelText('Local IP')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Local Port')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Assignment mode')).toHaveTextContent('Manual');
    expect(screen.getByLabelText('Port')).toHaveValue('8100');

    fireEvent.change(screen.getByLabelText('Port'), { target: { value: '8200' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ localPort: '8200', localIp: '', register: true });
  });

  it('does not force register data when editing a Trunk', () => {
    const onUpdate = vi.fn();

    render(
      <SipInstanceProperties
        node={{
          id: 'trunk-1',
          type: 'trunk',
          position: { x: 0, y: 0 },
          data: {
            label: 'trunk',
            ani: '07012345678',
            register: false,
            useCustomLocalEndpoint: true,
            localPort: '8300',
          },
        } as any}
        onUpdate={onUpdate}
      />
    );

    expect(screen.queryByLabelText('Register')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Use authentication')).not.toBeInTheDocument();
    expect(screen.getByLabelText('ANI')).toHaveValue('07012345678');
    expect(screen.getByLabelText('Trunk Peer')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('ANI'), { target: { value: '0212345678' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ ani: '0212345678' });

    fireEvent.change(screen.getByLabelText('Port'), { target: { value: '8400' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ localPort: '8400', localIp: '' });
  });
});
