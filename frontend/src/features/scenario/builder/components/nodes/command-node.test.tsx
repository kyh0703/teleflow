// @vitest-environment jsdom

import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CommandNode } from './command-node';

interface MockNodeShellProps {
  title: string;
  summary?: string | null;
  children?: ReactNode;
  tone?: 'sipInstance' | 'command' | 'event';
}

const state = {
  validationErrors: [] as Array<{ nodeId: string }>,
  updateNodeData: vi.fn(),
  executionNodeState: null as { status: string } | null,
  nodeShellProps: [] as MockNodeShellProps[],
};

vi.mock('../../store/flow-editor-context', () => ({
  useFlowEditorActions: () => ({
    updateNodeData: state.updateNodeData,
  }),
  useFlowEditorValidationErrors: () => state.validationErrors,
}));

vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionNodeState: () => state.executionNodeState,
}));

vi.mock('./node-shell', () => ({
  NodeShell: (props: MockNodeShellProps) => {
    state.nodeShellProps.push(props);

    return (
      <div>
        <div>{props.title}</div>
        {props.summary ? <div>{props.summary}</div> : null}
        {props.children}
      </div>
    );
  },
}));

describe('CommandNode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.validationErrors = [];
    state.executionNodeState = null;
    state.nodeShellProps = [];
  });

  it('renders an inline makecall input with normalized legacy value', () => {
    render(
      <CommandNode
        {...({
          id: 'cmd-1',
          type: 'command',
          selected: false,
          data: {
            label: 'MakeCall',
            command: 'MakeCall',
            targetUri: 'sip:200@example.com',
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('MakeCall number')).toHaveValue('200');

    fireEvent.change(screen.getByLabelText('MakeCall number'), { target: { value: '4300_1' } });

    expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-1', {
      number: '4300_1',
      targetUri: undefined,
      targetUser: undefined,
      targetHost: undefined,
    });
  });

  it('keeps summary rendering for non-makecall commands', () => {
    render(
      <CommandNode
        {...({
          id: 'cmd-2',
          type: 'command',
          selected: false,
          data: {
            label: 'BlindTransfer',
            command: 'BlindTransfer',
            number: '4300',
          },
        } as any)}
      />
    );

    expect(screen.queryByLabelText('MakeCall number')).not.toBeInTheDocument();
    expect(screen.getByText('4300')).toBeInTheDocument();
    expect(state.nodeShellProps[0]?.tone).toBe('command');
  });
});
