// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SipInstanceProperties } from './sip-instance-properties';

const state = {
  sipInstances: [
    {
      id: 'pbx-1',
      name: 'HQ SIP',
      host: 'pbx.example.com',
      port: '5070',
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

  it('renders codec priority section without redundant helper copy', () => {
    render(
      <SipInstanceProperties
        node={
          {
            id: 'sip-1',
            type: 'sipInstance',
            position: { x: 0, y: 0 },
            data: {
              label: '4300',
              dn: '4300',
              register: true,
              pbxInstanceId: 'pbx-1',
              codecs: ['PCMU', 'PCMA'],
            },
          } as any
        }
        onUpdate={vi.fn()}
      />
    );

    expect(screen.getByText('코덱 우선순위')).toBeInTheDocument();
    expect(screen.queryByText('Preferred Codecs')).not.toBeInTheDocument();
    expect(screen.queryByText('Drag to reorder priority.')).not.toBeInTheDocument();
    expect(screen.getByText('PCMU')).toBeInTheDocument();
    expect(screen.getByText('PCMA')).toBeInTheDocument();
  });
});
