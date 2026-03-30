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

  it('renders an inline blind transfer input with normalized legacy value', () => {
    render(
      <CommandNode
        {...({
          id: 'cmd-2',
          type: 'command',
          selected: false,
          data: {
            label: 'BlindTransfer',
            command: 'BlindTransfer',
            targetUser: '200',
            targetHost: 'pbx.example.com',
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('BlindTransfer number')).toHaveValue('200');

    fireEvent.change(screen.getByLabelText('BlindTransfer number'), { target: { value: '4300' } });

    expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-2', {
      number: '4300',
      targetUri: undefined,
      targetUser: undefined,
      targetHost: undefined,
    });
  });

  it('renders inline send dtmf editors and normalizes updates', () => {
    render(
      <CommandNode
        {...({
          id: 'cmd-3',
          type: 'command',
          selected: false,
          data: {
            label: 'SendDTMF',
            command: 'SendDTMF',
            digits: '12',
            intervalMs: 120,
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('SendDTMF digits')).toHaveValue('12');
    expect(screen.getByLabelText('SendDTMF interval')).toHaveValue(120);
    expect(screen.getByText('Valid: 0-9, *, #, A-D (max 20 digits)')).toBeInTheDocument();
    expect(screen.getByText('Delay between each digit (min: 50ms, default: 100ms)')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('SendDTMF digits'), { target: { value: '9z#d' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-3', { digits: '9#D' });

    fireEvent.change(screen.getByLabelText('SendDTMF interval'), { target: { value: '25' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-3', { intervalMs: 50 });
  });

  it('keeps summary rendering for non-inline commands', () => {
    render(
      <CommandNode
        {...({
          id: 'cmd-4',
          type: 'command',
          selected: false,
          data: {
            label: 'PlayAudio',
            command: 'PlayAudio',
            filePath: 'C:\\temp\\tone.wav',
          },
        } as any)}
      />
    );

    expect(screen.queryByLabelText('MakeCall number')).not.toBeInTheDocument();
    expect(screen.getByText('tone.wav')).toBeInTheDocument();
  });
});
