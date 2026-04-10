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
            event: 'TIMEOUT',
            timeout: 5000,
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('TIMEOUT delay')).toHaveValue(5000);
    expect(screen.getByLabelText('TIMEOUT delay')).toHaveAttribute('min', '1');

    fireEvent.change(screen.getByLabelText('TIMEOUT delay'), { target: { value: '750' } });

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
            event: 'INCOMING',
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('INCOMING delay')).toHaveValue(10000);
    expect(screen.getByLabelText('INCOMING match mode')).toHaveValue('any_caller');
    expect(screen.queryByLabelText('INCOMING caller number')).not.toBeInTheDocument();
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
            event: 'TIMEOUT',
            timeout: 5000,
          },
        } as any)}
      />
    );

    fireEvent.change(screen.getByLabelText('TIMEOUT delay'), { target: { value: '0' } });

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
            event: 'INCOMING',
            matchMode: 'caller_number',
            number: '4300',
            timeout: 5000,
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('INCOMING match mode')).toHaveValue('caller_number');
    expect(screen.getByLabelText('INCOMING caller number')).toHaveValue('4300');
    expect(screen.getByLabelText('INCOMING delay')).toHaveValue(5000);

    fireEvent.change(screen.getByLabelText('INCOMING caller number'), { target: { value: '4605' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-2', {
      matchMode: 'caller_number',
      number: '4605',
    });

    fireEvent.change(screen.getByLabelText('INCOMING match mode'), { target: { value: 'any_caller' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-2', {
      matchMode: 'any_caller',
    });

    fireEvent.change(screen.getByLabelText('INCOMING delay'), { target: { value: '1200' } });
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
            event: 'INCOMING',
            number: '4300',
            timeout: 5000,
          },
        } as any)}
      />
    );

    expect(screen.getByLabelText('INCOMING match mode')).toHaveValue('caller_number');
    expect(screen.getByLabelText('INCOMING caller number')).toHaveValue('4300');

    fireEvent.change(screen.getByLabelText('INCOMING caller number'), { target: { value: '' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('evt-legacy', {
      matchMode: 'caller_number',
      number: '',
    });
  });

  it('keeps summary rendering for non-inline events', () => {
    render(
      <EventNode
        {...({
          id: 'evt-3',
          type: 'event',
          selected: false,
          data: {
            label: 'DTMF Received',
            event: 'DTMFReceived',
            expectedDigit: '5',
          },
        } as any)}
      />
    );

    expect(screen.queryByLabelText('TIMEOUT delay')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('INCOMING caller number')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('INCOMING delay')).not.toBeInTheDocument();
    expect(screen.getByText('Expect 5')).toBeInTheDocument();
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
            event: 'CONNECTED',
          },
        } as any)}
      />
    );

    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.queryByLabelText('TIMEOUT delay')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('INCOMING caller number')).not.toBeInTheDocument();
  });
});
