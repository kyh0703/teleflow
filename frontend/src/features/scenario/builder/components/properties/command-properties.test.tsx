// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';

import { CommandProperties } from './command-properties';

const flowState = {
  nodes: [
    {
      id: 'inst-a',
      type: 'sipInstance',
      position: { x: 0, y: 0 },
      data: { label: 'Instance A', dn: '4300' },
    },
    {
      id: 'inst-b',
      type: 'sipInstance',
      position: { x: 0, y: 0 },
      data: { label: 'Instance B', dn: '4300_1' },
    },
  ],
  edges: [{ id: 'e1', source: 'inst-a', target: 'cmd-1' }],
};

vi.mock('../../store/flow-editor-context', () => ({
  useFlowEditorNodes: () => flowState.nodes,
  useFlowEditorEdges: () => flowState.edges,
}));

vi.mock('../../../../../../wailsjs/go/binding/MediaBinding', () => ({
  SelectWAVFile: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('CommandProperties', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows assigned sip number context for remaining properties-backed commands', () => {
    render(
      <CommandProperties
        node={{
          id: 'cmd-1',
          type: 'command',
          position: { x: 0, y: 0 },
          data: {
            label: 'PlayAudio',
            command: 'PlayAudio',
          },
        } as any}
        onUpdate={vi.fn()}
      />
    );

    expect(screen.getByText('Assigned SIP Number')).toBeInTheDocument();
    expect(screen.getByText('Connect this node to a SIP Instance chain from the canvas.')).toBeInTheDocument();
  });

  it('updates mute transfer ids through the remaining properties form', () => {
    const onUpdate = vi.fn();

    render(
      <CommandProperties
        node={{
          id: 'cmd-1',
          type: 'command',
          position: { x: 0, y: 0 },
          data: {
            label: 'MuteTransfer',
            command: 'MuteTransfer',
            primaryCallId: 'call-a',
            consultCallId: 'call-b',
          },
        } as any}
        onUpdate={onUpdate}
      />
    );

    fireEvent.change(screen.getByLabelText('Primary Call ID'), { target: { value: 'primary-next' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ primaryCallId: 'primary-next' });

    fireEvent.change(screen.getByLabelText('Consult Call ID'), { target: { value: 'consult-next' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ consultCallId: 'consult-next' });
  });
});
