// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPbxSelectionUpdate, SipInstanceProperties } from './sip-instance-properties';

const state = {
  sipInstances: [
    {
      id: 'pbx-1',
      name: 'HQ SIP',
      host: 'pbx.example.com',
      port: '5070',
      transport: 'UDP',
      registerInterval: '300',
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
        connectionTitle: 'PBX Settings',
        sipSettingsLabel: 'PBX Settings',
        sipSettingsPlaceholder: 'Select SIP settings...',
        noSipInstanceHint: 'Add SIP settings first in Settings to connect this Start.',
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

    expect(screen.getByLabelText('Number')).toHaveAttribute('placeholder', 'Enter SIP number');
    expect(screen.queryByPlaceholderText('4300')).not.toBeInTheDocument();
  });

  it('shows register auth controls only when register is enabled', () => {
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

    expect(screen.queryByLabelText('Use authentication')).not.toBeInTheDocument();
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
    expect(screen.getByRole('heading', { name: 'PBX Settings' })).toBeInTheDocument();
    expect(screen.queryByText('This Start uses the selected SIP settings when the chain runs.')).not.toBeInTheDocument();
    expect(screen.getByText('Codec Priority')).toBeInTheDocument();
    expect(screen.getByLabelText('PBX Settings')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('아이디'), { target: { value: 'bob' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ authId: 'bob' });

    fireEvent.change(screen.getByLabelText('패스워드'), { target: { value: 'next-secret' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ authPassword: 'next-secret' });
  });

  it('snapshots the selected PBX endpoint into the Start node data', () => {
    expect(buildPbxSelectionUpdate('pbx-1', state.sipInstances as any)).toEqual({
      pbxInstanceId: 'pbx-1',
      serverId: 'pbx-1',
      pbxHost: 'pbx.example.com',
      pbxPort: '5070',
      pbxTransport: 'UDP',
      registerIntervalSeconds: 300,
    });
  });

  it('clears the PBX endpoint snapshot when PBX selection is removed', () => {
    expect(buildPbxSelectionUpdate('none', state.sipInstances as any)).toEqual({
      pbxInstanceId: undefined,
      serverId: undefined,
      pbxHost: undefined,
      pbxPort: undefined,
      pbxTransport: undefined,
      registerIntervalSeconds: undefined,
    });
  });
});
