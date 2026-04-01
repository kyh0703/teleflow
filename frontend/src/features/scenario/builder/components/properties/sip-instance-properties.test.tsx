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

    expect(screen.queryByLabelText('인증 사용')).not.toBeInTheDocument();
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

    fireEvent.change(screen.getByLabelText('ID'), { target: { value: 'bob' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ authId: 'bob' });

    fireEvent.change(screen.getByLabelText('PWD'), { target: { value: 'next-secret' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ authPassword: 'next-secret' });
  });
});
