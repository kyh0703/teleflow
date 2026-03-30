// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CommandNode } from './command-node';

const state = {
  validationErrors: [] as Array<{ nodeId: string }>,
  updateNodeData: vi.fn(),
  executionNodeState: null as { status: string } | null,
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
  NodeShell: ({ title, summary, children }: { title: string; summary?: string | null; children?: any }) => (
    <div>
      <div>{title}</div>
      {summary ? <div>{summary}</div> : null}
      {children}
    </div>
  ),
}));

describe('CommandNode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.validationErrors = [];
    state.executionNodeState = null;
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
  });
});
