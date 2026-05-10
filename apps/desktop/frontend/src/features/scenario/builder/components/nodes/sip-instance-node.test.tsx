// @vitest-environment jsdom

import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SipInstanceNode } from './sip-instance-node';

interface MockNodeShellProps {
  status?: 'running' | 'completed' | 'failed' | 'error' | null;
  title: string;
  icon?: ReactNode;
  children?: ReactNode;
  tone?: 'sipInstance' | 'command' | 'event';
  selected?: boolean;
  showTargetHandle?: boolean;
  headerBadge?: ReactNode;
}

const state = {
  validationErrors: [] as Array<{ nodeId: string }>,
  nodes: [] as any[],
  edges: [] as any[],
  nodeStates: {} as Record<string, { nodeId: string; status: string; startedAt?: number; completedAt?: number }>,
  instanceStates: {} as Record<string, { instanceId: string; phase: 'register'; status: string; startedAt?: number; completedAt?: number }>,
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
  useExecutionInstanceStates: () => state.instanceStates,
  useExecutionInstanceState: (instanceId: string) => state.instanceStates[instanceId],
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
        <div data-testid="node-icon">{props.icon}</div>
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
    state.instanceStates = {};
    state.nodeShellProps = [];
  });

  it('still forwards sip instance tone and neutral selection through the shared shell', () => {
    const { container } = render(
      <SipInstanceNode
        {...({
          id: 'sip-1',
          type: 'sipInstance',
          selected: true,
          data: {
            label: '4300',
            dn: '4300',
            pbxInstanceId: 'pbx-1',
            register: false,
            codecs: ['PCMU'],
          },
        } as any)}
      />
    );

    expect(container.querySelector('.lucide-phone')).toBeInTheDocument();
    expect(state.nodeShellProps[0]).toEqual(
      expect.objectContaining({
        title: 'Phone',
        tone: 'sipInstance',
        selected: true,
        showTargetHandle: false,
      })
    );
    expect(screen.getByText('HQ SIP')).toBeInTheDocument();
    expect(screen.getByText('pbx.example.com:5070')).toBeInTheDocument();
    expect(screen.getByText('Registrar')).toBeInTheDocument();
    expect(screen.getByText('Endpoint')).toBeInTheDocument();
    expect(screen.getByText('Register')).toBeInTheDocument();
    expect(screen.queryByText('Auth')).not.toBeInTheDocument();
    expect(screen.queryByText('Register On')).not.toBeInTheDocument();
    expect(screen.queryByText('Auth Off')).not.toBeInTheDocument();
  });

  it('renders register and auth summary badges with distinct colors only when enabled', () => {
    render(
      <SipInstanceNode
        {...({
          id: 'sip-1',
          type: 'sipInstance',
          selected: false,
          data: {
            label: '4300',
            dn: '4300',
            pbxInstanceId: 'pbx-1',
            register: true,
            registerAuth: true,
          },
        } as any)}
      />
    );

    expect(screen.getByText('Register')).toHaveClass('border-primary/20', 'bg-primary/[0.08]', 'text-[var(--accent-text)]');
    expect(screen.getByText('Auth')).toHaveClass('border-[#d2d2d7]', 'bg-[#fafafc]', 'text-[#6e6e73]');
    expect(screen.queryByText('Register Off')).not.toBeInTheDocument();
    expect(screen.queryByText('Auth On')).not.toBeInTheDocument();
  });

  it('stays neutral when registration is enabled but no instance runtime state exists yet', () => {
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

  it('uses register runtime state ahead of downstream chain failures when registration is enabled', () => {
    state.nodes = [
      { id: 'sip-1', type: 'sipInstance', data: { dn: '100' } },
      { id: 'cmd-1', type: 'command', data: { command: 'Answer' } },
    ];
    state.edges = [{ id: 'edge-1', source: 'sip-1', target: 'cmd-1' }];
    state.nodeStates = {
      'cmd-1': {
        nodeId: 'cmd-1',
        status: 'failed',
        completedAt: 200,
      },
    };
    state.instanceStates = {
      'sip-1': {
        instanceId: 'sip-1',
        phase: 'register',
        status: 'completed',
        startedAt: 100,
        completedAt: 120,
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

  it('falls back to assigned chain status for trunks because registration is disabled', () => {
    state.nodes = [
      { id: 'sip-1', type: 'trunk', data: { label: 'trunk', ani: '07012345678' } },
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
          type: 'trunk',
          selected: false,
          data: {
            label: 'trunk',
            ani: '07012345678',
            register: false,
          },
        } as any)}
      />
    );

    expect(state.nodeShellProps[0]?.status).toBe('completed');
    expect(screen.getByText('ANI')).toBeInTheDocument();
    expect(screen.getByText('07012345678')).toBeInTheDocument();
    expect(screen.queryByText('Register')).not.toBeInTheDocument();
    expect(screen.queryByText('Auth')).not.toBeInTheDocument();
  });
});
