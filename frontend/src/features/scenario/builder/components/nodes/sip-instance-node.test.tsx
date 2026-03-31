// @vitest-environment jsdom

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import { SipInstanceNode } from './sip-instance-node';

interface MockNodeShellProps {
  title: string;
  children?: ReactNode;
  tone?: 'sipInstance' | 'command' | 'event';
  selected?: boolean;
  showTargetHandle?: boolean;
}

const state = {
  validationErrors: [] as Array<{ nodeId: string }>,
  executionStatus: 'idle' as 'idle' | 'running',
};

vi.mock('../../store/flow-editor-context', () => ({
  useFlowEditorValidationErrors: () => state.validationErrors,
}));

vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionStatus: () => state.executionStatus,
}));

vi.mock('@/features/settings/store/app-settings-store', () => ({
  usePbxInstances: () => [
    {
      id: 'pbx-1',
      name: 'HQ SIP',
      host: 'pbx.example.com',
      port: '5070',
    },
  ],
}));

const nodeShellSpy = vi.fn<(props: MockNodeShellProps) => JSX.Element>();

vi.mock('./node-shell', () => ({
  NodeShell: (props: MockNodeShellProps) => {
    nodeShellSpy(props);

    return (
      <div>
        <div>{props.title}</div>
        {props.children}
      </div>
    );
  },
}));

describe('SipInstanceNode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.validationErrors = [];
    state.executionStatus = 'idle';
  });

  it('keeps the sip instance tone while forwarding selected state to the shared shell', () => {
    render(
      <SipInstanceNode
        {...({
          id: 'sip-1',
          type: 'sipInstance',
          selected: true,
          data: {
            label: '4300',
            dn: '4300',
            pbxInstanceId: 'pbx-1',
            register: true,
            codecs: ['PCMU'],
          },
        } as any)}
      />
    );

    expect(nodeShellSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        tone: 'sipInstance',
        selected: true,
        showTargetHandle: false,
      })
    );
    expect(screen.getByText('HQ SIP')).toBeInTheDocument();
    expect(screen.getByText('pbx.example.com:5070')).toBeInTheDocument();
  });
});
