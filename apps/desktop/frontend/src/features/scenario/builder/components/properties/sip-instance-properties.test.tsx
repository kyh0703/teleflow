// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
  useI18n: () => ({
    messages: {
      sipInstanceProperties: {
        basicInfoTitle: 'DN Settings',
        registerAuthLabel: 'Use authentication',
        localEndpointTitle: 'Port Settings',
        localEndpointModeLabel: 'Assignment mode',
        autoLocalEndpointLabel: 'Auto',
        manualLocalEndpointLabel: 'Manual',
        localPortLabel: 'Port',
        connectionTitle: 'PBX Settings',
        sipSettingsLabel: 'PBX Settings',
        sipSettingsPlaceholder: 'Select SIP settings...',
        noSipInstanceHint: 'Add SIP settings first in Settings to connect this SIP.',
        codecsTitle: 'Codec Priority',
      },
    },
  }),
}));

describe('SipInstanceProperties', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    expect(screen.queryByLabelText('아이디')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('패스워드')).not.toBeInTheDocument();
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

    fireEvent.change(screen.getByLabelText('아이디'), { target: { value: 'bob' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ authId: 'bob', register: true });

    fireEvent.change(screen.getByLabelText('패스워드'), { target: { value: 'next-secret' } });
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
