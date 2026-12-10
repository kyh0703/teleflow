// @vitest-environment jsdom

import type { ComponentProps, ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CommandNode } from './command-node';

vi.mock('../../../../../../bindings/teleflow/internal/adapters/wails/binding/mediabinding', () => ({
  SelectWAVFile: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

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

  it('edits the Answer trigger and its timeout inline', () => {
    const props = { id: 'answer', type: 'command', selected: false, data: { label: 'Answer', command: 'Answer' } };
    const { rerender } = render(<CommandNode {...(props as ComponentProps<typeof CommandNode>)} />);
    expect(screen.getByLabelText('Answer when')).toHaveValue('');
    expect(screen.getByRole('option', { name: /^Auto/ })).toHaveProperty('selected', true);
    expect(screen.getByLabelText('Answer timeout (ms)')).toHaveValue(10000);
    fireEvent.change(screen.getByLabelText('Answer when'), { target: { value: 'immediate' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('answer', { answerTrigger: 'immediate' });
    rerender(<CommandNode {...({ ...props, data: { ...props.data, answerTrigger: 'immediate' } } as ComponentProps<typeof CommandNode>)} />);
    expect(screen.queryByLabelText('Answer timeout (ms)')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Answer when'), { target: { value: 'notify-talk' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('answer', { answerTrigger: 'notify-talk' });
    rerender(<CommandNode {...({ ...props, data: { ...props.data, answerTrigger: 'notify-talk' } } as ComponentProps<typeof CommandNode>)} />);
    expect(screen.getByLabelText('Answer timeout (ms)')).toHaveValue(10000);
    fireEvent.change(screen.getByLabelText('Answer timeout (ms)'), { target: { value: '2500' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('answer', { timeout: 2500 });
    fireEvent.change(screen.getByLabelText('Answer when'), { target: { value: 'auto-answer-header' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('answer', { answerTrigger: 'auto-answer-header' });
    fireEvent.change(screen.getByLabelText('Answer when'), { target: { value: '' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('answer', { answerTrigger: '' });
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
    expect(screen.getByLabelText('MakeCall number')).toHaveClass('border-border', 'bg-card');
    expect(screen.getByLabelText('MakeCall number')).not.toHaveClass('border-slate-200');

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
    expect(screen.getByText('Valid: 0-9, *, #, A-D or {{column}} (max 20 digits or placeholders)')).toBeInTheDocument();
    expect(screen.getByText('Delay between each digit (min: 50ms, default: 100ms)')).toBeInTheDocument();

    const transport = screen.getByLabelText('SendDTMF transport');
    expect(transport).toHaveValue('rtp');
    fireEvent.change(transport, { target: { value: 'inband' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-3', { dtmfMode: 'inband' });

    fireEvent.change(screen.getByLabelText('SendDTMF digits'), { target: { value: '9z#d' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-3', { digits: '9#D' });

    fireEvent.change(screen.getByLabelText('SendDTMF interval'), { target: { value: '25' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-3', { intervalMs: 50 });
  });

  it('preserves values placeholders while typing DTMF digits', () => {
    render(<CommandNode {...({ id: 'cmd-values', type: 'command', data: { label: 'SendDTMF', command: 'SendDTMF' } } as Parameters<typeof CommandNode>[0])} />);
    const input = screen.getByLabelText('SendDTMF digits');
    for (const value of ['{', '{{', '{{p', '{{pi', '{{pin', '{{pin}', '{{pin}}', '{{pin}}#']) {
      fireEvent.change(input, { target: { value } });
      expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-values', { digits: value });
    }
    fireEvent.change(input, { target: { value: 'z{{pin}}#d!' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-values', { digits: '{{pin}}#D' });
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
            playbackMode: 'loop',
            timeout: 3200,
          },
        } as any)}
      />
    );

    expect(screen.queryByLabelText('MakeCall number')).not.toBeInTheDocument();
    expect(screen.getByText('tone.wav')).toBeInTheDocument();
    expect(screen.getByText('Mode')).toBeInTheDocument();
    expect(screen.getByText('Loop')).toBeInTheDocument();
    expect(screen.getByText('Loop For')).toBeInTheDocument();
    expect(screen.getByText('3200ms')).toBeInTheDocument();
    expect(state.nodeShellProps[0]?.tone).toBe('command');
  });

  it('renders inline ringing file controls without a 180 summary', () => {
    render(
      <CommandNode
        {...({
          id: 'cmd-ringing',
          type: 'command',
          selected: false,
          data: {
            label: 'Ringing',
            command: 'Ringing',
          },
        } as any)}
      />
    );

    expect(screen.getByText('Ringing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select File' })).toBeInTheDocument();
    expect(screen.queryByText('180 Ringing')).not.toBeInTheDocument();
  });

  it('shows the selected early media filename for Ringing', () => {
    render(
      <CommandNode
        {...({
          id: 'cmd-ringing-file',
          type: 'command',
          selected: false,
          data: {
            label: 'Ringing',
            command: 'Ringing',
            filePath: '/tmp/ringback.wav',
          },
        } as any)}
      />
    );

    expect(screen.getByText('ringback.wav')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
  });

  it('selects and clears the ringing early media file inline', async () => {
    const { SelectWAVFile } = await import('../../../../../../bindings/teleflow/internal/adapters/wails/binding/mediabinding');
    vi.mocked(SelectWAVFile).mockResolvedValue('/tmp/early-media.wav');

    render(
      <CommandNode
        {...({
          id: 'cmd-ringing-inline',
          type: 'command',
          selected: false,
          data: {
            label: 'Ringing',
            command: 'Ringing',
          },
        } as any)}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Select File' }));
    await waitFor(() =>
      expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-ringing-inline', { filePath: '/tmp/early-media.wav' })
    );

    render(
      <CommandNode
        {...({
          id: 'cmd-ringing-inline',
          type: 'command',
          selected: false,
          data: {
            label: 'Ringing',
            command: 'Ringing',
            filePath: '/tmp/early-media.wav',
          },
        } as any)}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-ringing-inline', { filePath: undefined });
  });

  it('renders reject inline autocomplete and stores parsed response codes', () => {
    render(
      <CommandNode
        {...({
          id: 'cmd-reject',
          type: 'command',
          selected: false,
          data: {
            label: 'Reject',
            command: 'Reject',
            responseCode: 486,
          },
        } as any)}
      />
    );

    expect(screen.getByText('Reject')).toBeInTheDocument();

    const input = screen.getByLabelText('Response Code');
    expect(input).toHaveValue('486 Busy Here');
    expect(input).toHaveAttribute('role', 'combobox');
    expect(input).toHaveAttribute('aria-autocomplete', 'list');

    fireEvent.change(input, { target: { value: '48' } });
    expect(state.updateNodeData).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '480' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cmd-reject', { responseCode: 480 });
    expect(state.nodeShellProps[0]?.tone).toBe('command');
  });

  it('shows Reject title for legacy Respond nodes', () => {
    render(
      <CommandNode
        {...({
          id: 'cmd-legacy-respond',
          type: 'command',
          selected: false,
          data: {
            label: 'Respond',
            command: 'Respond',
            responseCode: 603,
          },
        } as any)}
      />
    );

    expect(screen.getByText('Reject')).toBeInTheDocument();
    expect(screen.queryByText('Respond')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Response Code')).toHaveValue('603 Decline');
  });

  it('keeps the command tone so only icon accent styling is applied by the shell', () => {
    render(
      <CommandNode
        {...({
          id: 'cmd-5',
          type: 'command',
          selected: false,
          data: {
            label: 'Answer',
            command: 'Answer',
          },
        } as any)}
      />
    );

    expect(state.nodeShellProps[0]?.tone).toBe('command');
  });
});
