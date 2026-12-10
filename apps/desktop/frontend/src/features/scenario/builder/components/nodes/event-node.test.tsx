// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EventNode } from './event-node';

const state = {
  validationErrors: [] as Array<{ nodeId: string }>,
  updateNodeData: vi.fn(),
  executionNodeState: null as { status: string } | null,
  nodeShellProps: [] as Array<Record<string, unknown>>,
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
  NodeShell: (props: { title: string; summary?: string | null; children?: any }) => {
    state.nodeShellProps.push(props as Record<string, unknown>);

    return (
      <div>
        <div>{props.title}</div>
        {props.summary != null ? <div>{props.summary}</div> : null}
        {props.children}
      </div>
    );
  },
}));

describe('EventNode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.validationErrors = [];
    state.executionNodeState = null;
    state.nodeShellProps = [];
  });

  it('renders an inline timeout input and updates timeout milliseconds', () => {
    render(
      <EventNode
        {...({
          id: 'evt-1',
          type: 'event',
          selected: false,
          data: {
            label: 'Timeout',
            event: 'Timeout',
            timeout: 5000,
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('Timeout delay')).toHaveValue(5000);
    expect(screen.getByLabelText('Timeout delay')).toHaveAttribute('min', '1');
    expect(screen.getByLabelText('Timeout delay')).toHaveClass('border-border', 'bg-card');
    expect(screen.getByLabelText('Timeout delay')).not.toHaveClass('border-slate-200');

    fireEvent.change(screen.getByLabelText('Timeout delay'), { target: { value: '750' } });

    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-1', {
      timeout: 750,
    });
    expect(state.nodeShellProps[state.nodeShellProps.length - 1]?.summary).toBeNull();
  });

  it('uses the default 10 second timeout when an inline event timeout is missing', () => {
    render(
      <EventNode
        {...({
          id: 'evt-10s',
          type: 'event',
          selected: false,
          data: {
            label: 'Incoming',
            event: 'Incoming',
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('Incoming delay')).toHaveValue(10000);
    expect(screen.getByLabelText('Incoming match mode')).toHaveValue('any_caller');
    expect(screen.queryByLabelText('Incoming caller number')).not.toBeInTheDocument();
  });

  it('clamps non-positive timeout input to 1 millisecond', () => {
    render(
      <EventNode
        {...({
          id: 'evt-1',
          type: 'event',
          selected: false,
          data: {
            label: 'Timeout',
            event: 'Timeout',
            timeout: 5000,
          },
        } as any)}
      />
    );

    fireEvent.change(screen.getByLabelText('Timeout delay'), { target: { value: '0' } });

    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-1', {
      timeout: 1,
    });
  });

  it('renders inline editors for incoming caller filter and timeout', () => {
    render(
      <EventNode
        {...({
          id: 'evt-2',
          type: 'event',
          selected: false,
          data: {
            label: 'Incoming',
            event: 'Incoming',
            matchMode: 'caller_number',
            number: '4300',
            timeout: 5000,
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('Incoming match mode')).toHaveValue('caller_number');
    expect(screen.getByRole('option', { name: 'Any' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Specific' })).toBeInTheDocument();
    expect(screen.getByLabelText('Incoming caller number')).toHaveValue('4300');
    expect(screen.getByLabelText('Incoming delay')).toHaveValue(5000);

    fireEvent.change(screen.getByLabelText('Incoming caller number'), { target: { value: '4605' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-2', {
      matchMode: 'caller_number',
      number: '4605',
    });

    fireEvent.change(screen.getByLabelText('Incoming match mode'), { target: { value: 'any_caller' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-2', {
      matchMode: 'any_caller',
    });

    fireEvent.change(screen.getByLabelText('Incoming delay'), { target: { value: '1200' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-2', {
      timeout: 1200,
    });
    expect(state.nodeShellProps[state.nodeShellProps.length - 1]?.summary).toBeNull();
  });

  it('keeps caller-number mode sticky when editing a legacy incoming filter', () => {
    render(
      <EventNode
        {...({
          id: 'evt-legacy',
          type: 'event',
          selected: false,
          data: {
            label: 'Incoming',
            event: 'Incoming',
            number: '4300',
            timeout: 5000,
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('Incoming match mode')).toHaveValue('caller_number');
    expect(screen.getByLabelText('Incoming caller number')).toHaveValue('4300');

    fireEvent.change(screen.getByLabelText('Incoming caller number'), { target: { value: '' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-legacy', {
      matchMode: 'caller_number',
      number: '',
    });
  });

  it('edits DTMF receive transport, expected digit, and timeout inline', () => {
    render(
      <EventNode
        {...({
          id: 'evt-3',
          type: 'event',
          selected: false,
          data: {
            label: 'DTMF Received',
            event: 'DtmfReceived',
            expectedDigit: '5',
            dtmfMode: 'inband',
            timeout: 3200,
          },
        } as any)}
      />
    );

    expect(screen.queryByLabelText('Timeout delay')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Incoming caller number')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Incoming delay')).not.toBeInTheDocument();
    const transport = screen.getByLabelText('Receive DTMF transport');
    expect(transport).toHaveValue('inband');
    expect(screen.getByLabelText('DTMF expected digit')).toHaveValue('5');
    expect(screen.getByLabelText('DTMF timeout')).toHaveValue(3200);
    fireEvent.change(transport, { target: { value: 'sip-info' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-3', { dtmfMode: 'sip-info' });
    fireEvent.change(screen.getByLabelText('DTMF expected digit'), { target: { value: 'Da' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-3', { expectedDigit: 'D' });
  });

  it('preserves one values placeholder while typing an expected digit', () => {
    render(<EventNode {...({ id: 'evt-values', type: 'event', data: { label: 'DTMF Received', event: 'DtmfReceived' } } as Parameters<typeof EventNode>[0])} />);
    const input = screen.getByLabelText('DTMF expected digit');
    for (const value of ['{', '{{', '{{c', '{{choice', '{{choice}', '{{choice}}']) {
      fireEvent.change(input, { target: { value } });
      expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-values', { expectedDigit: value });
    }
    fireEvent.change(input, { target: { value: '{{choice}}#' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-values', { expectedDigit: '{{choice}}' });
  });

  it('renders the Connected event label without inline controls', () => {
    render(
      <EventNode
        {...({
          id: 'evt-connected',
          type: 'event',
          selected: false,
          data: {
            label: 'Connected',
            event: 'Connected',
          },
        } as any)}
      />
    );

    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.queryByLabelText('Timeout delay')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Incoming caller number')).not.toBeInTheDocument();
  });

  it('renders Alerted for the canonical and legacy ringing event names', () => {
    const { rerender } = render(
      <EventNode
        {...({
          id: 'evt-alerted',
          type: 'event',
          selected: false,
          data: {
            label: 'Alerted',
            event: 'Alerted',
          },
        } as any)}
      />
    );

    expect(screen.getByText('Alerted')).toBeInTheDocument();

    rerender(
      <EventNode
        {...({
          id: 'evt-legacy-ringing',
          type: 'event',
          selected: false,
          data: {
            label: 'Alerted',
            event: 'RINGING',
          },
        } as any)}
      />
    );

    expect(screen.getByText('Alerted')).toBeInTheDocument();
  });
});
