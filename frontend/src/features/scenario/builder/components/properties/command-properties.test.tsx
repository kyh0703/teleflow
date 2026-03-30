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

  it('renders number combobox with normalized legacy blind transfer value', () => {
    render(
      <CommandProperties
        node={{
          id: 'cmd-1',
          type: 'command',
          position: { x: 0, y: 0 },
          data: {
            label: 'BlindTransfer',
            command: 'BlindTransfer',
            targetUser: '200',
            targetHost: 'pbx.example.com',
          },
        } as any}
        onUpdate={vi.fn()}
      />
    );

    expect(screen.getByRole('combobox', { name: 'Number' })).toHaveValue('200');
    expect(screen.queryByRole('button', { name: '4300' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '4300_1' })).not.toBeInTheDocument();
  });

  it('writes through normalized number updates and clears legacy target fields', () => {
    const onUpdate = vi.fn();

    render(
      <CommandProperties
        node={{
          id: 'cmd-1',
          type: 'command',
          position: { x: 0, y: 0 },
          data: {
            label: 'BlindTransfer',
            command: 'BlindTransfer',
            targetUser: 'legacy-user',
            targetHost: 'legacy-host',
          },
        } as any}
        onUpdate={onUpdate}
      />
    );

    const trigger = screen.getAllByRole('combobox')[1];

    fireEvent.click(trigger);
    fireEvent.click(screen.getByText('4300_1'));

    expect(onUpdate).toHaveBeenLastCalledWith({
      number: '4300_1',
      targetUri: undefined,
      targetUser: undefined,
      targetHost: undefined,
    });
  });
});
