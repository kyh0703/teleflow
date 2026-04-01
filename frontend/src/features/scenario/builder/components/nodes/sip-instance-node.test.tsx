// @vitest-environment jsdom

import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SipInstanceNode } from './sip-instance-node';

interface MockNodeShellProps {
  status?: 'running' | 'completed' | 'failed' | 'error' | null;
  title: string;
  children?: ReactNode;
  tone?: 'sipInstance' | 'command' | 'event';
  selected?: boolean;
  showTargetHandle?: boolean;
}

const state = {
  validationErrors: [] as Array<{ nodeId: string }>,
  nodes: [] as any[],
  edges: [] as any[],
  nodeStates: {} as Record<string, { nodeId: string; status: string; startedAt?: number; completedAt?: number }>,
  nodeShellProps: [] as MockNodeShellProps[],
  sipInstances: [
    {
      id: 'pbx-1',
      name: 'HQ SIP',
      host: 'pbx.example.com',
      port: '5070',
    },
  ],
};

vi.mock('../../store/flow-editor-context', () => ({
  useFlowEditorValidationErrors: () => state.validationErrors,
  useFlowEditorNodes: () => state.nodes,
  useFlowEditorEdges: () => state.edges,
}));

vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionNodeStates: () => state.nodeStates,
}));

vi.mock('@/features/settings/store/app-settings-store', () => ({
  usePbxInstances: () => state.sipInstances,
}));

vi.mock('./node-shell', () => ({
  NodeShell: (props: MockNodeShellProps) => {
    state.nodeShellProps.push(props);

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
    state.nodes = [];
    state.edges = [];
    state.nodeStates = {};
    state.nodeShellProps = [];
  });

  it('still forwards sip instance tone and neutral selection through the shared shell', () => {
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

    expect(state.nodeShellProps[0]).toEqual(
      expect.objectContaining({
        title: 'SIP Instance',
        tone: 'sipInstance',
        selected: true,
        showTargetHandle: false,
      })
    );
    expect(screen.getByText('HQ SIP')).toBeInTheDocument();
    expect(screen.getByText('pbx.example.com:5070')).toBeInTheDocument();
  });

  it('uses only its assigned chain to derive a running status', () => {
    state.nodes = [
      { id: 'sip-1', type: 'sipInstance', data: { dn: '100' } },
      { id: 'sip-2', type: 'sipInstance', data: { dn: '200' } },
      { id: 'cmd-1', type: 'command', data: { command: 'Answer' } },
      { id: 'cmd-2', type: 'command', data: { command: 'Answer' } },
    ];
    state.edges = [
      { id: 'edge-1', source: 'sip-1', target: 'cmd-1' },
      { id: 'edge-2', source: 'sip-2', target: 'cmd-2' },
    ];
    state.nodeStates = {
      'cmd-2': {
        nodeId: 'cmd-2',
        status: 'running',
        startedAt: 100,
      },
    };

    render(
      <SipInstanceNode
        {...({
          id: 'sip-1',
          type: 'sipInstance',
          selected: false,
          data: {
            label: '100',
            dn: '100',
            register: true,
          },
        } as any)}
      />
    );

    expect(state.nodeShellProps[0]?.status).toBeNull();
  });

  it('marks the instance as completed when its chain completed without failures', () => {
    state.nodes = [
      { id: 'sip-1', type: 'sipInstance', data: { dn: '100' } },
      { id: 'cmd-1', type: 'command', data: { command: 'Answer' } },
    ];
    state.edges = [{ id: 'edge-1', source: 'sip-1', target: 'cmd-1' }];
    state.nodeStates = {
      'cmd-1': {
        nodeId: 'cmd-1',
        status: 'completed',
        completedAt: 200,
      },
    };

    render(
      <SipInstanceNode
        {...({
          id: 'sip-1',
          type: 'sipInstance',
          selected: false,
          data: {
            label: '100',
            dn: '100',
            register: true,
          },
        } as any)}
      />
    );

    expect(state.nodeShellProps[0]?.status).toBe('completed');
  });
});
