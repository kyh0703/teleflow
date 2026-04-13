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
        basicInfoTitle: 'Start Node',
        basicInfoDescription: 'Set the number and register behavior for this start point.',
        registerAuthLabel: 'Use authentication',
        connectionTitle: 'Referenced SIP Settings',
        connectionDescription: 'This Start Node uses the selected SIP settings when the chain runs.',
        sipSettingsLabel: 'SIP Settings',
        sipSettingsPlaceholder: 'Select SIP settings...',
        noSipInstanceHint: 'Add SIP settings first in Settings to connect this Start Node.',
        codecsTitle: 'Codec Priority',
      },
    },
  }),
}));

describe('SipInstanceProperties', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    expect(screen.queryByLabelText('ID')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('PWD')).not.toBeInTheDocument();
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

    expect(screen.getByText('Start Node')).toBeInTheDocument();
    expect(screen.getByText('Set the number and register behavior for this start point.')).toBeInTheDocument();
    expect(screen.getByText('Referenced SIP Settings')).toBeInTheDocument();
    expect(screen.getByText('This Start Node uses the selected SIP settings when the chain runs.')).toBeInTheDocument();
    expect(screen.getByText('Codec Priority')).toBeInTheDocument();
    expect(screen.getByLabelText('SIP Settings')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('ID'), { target: { value: 'bob' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ authId: 'bob' });

    fireEvent.change(screen.getByLabelText('PWD'), { target: { value: 'next-secret' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ authPassword: 'next-secret' });
  });
});
