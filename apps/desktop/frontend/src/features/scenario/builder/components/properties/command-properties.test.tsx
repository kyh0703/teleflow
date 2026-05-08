// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';

import { CommandProperties } from './command-properties';

const flowState: { nodes: any[]; edges: any[] } = {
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

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/components/ui/switch', () => ({
  Switch: ({
    checked,
    onCheckedChange,
    'aria-label': ariaLabel,
  }: {
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
    'aria-label'?: string;
  }) => (
    <button
      type="button"
      role="switch"
      aria-label={ariaLabel}
      aria-checked={checked ? 'true' : 'false'}
      onClick={() => onCheckedChange?.(!checked)}
    />
  ),
}));

describe('CommandProperties', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    flowState.nodes = [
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
    ];
    flowState.edges = [{ id: 'e1', source: 'inst-a', target: 'cmd-1' }];
  });

  it('hides sip assignment context for play audio and renders toggle-based playback controls', () => {
    const onUpdate = vi.fn();

    render(
      <CommandProperties
        node={{
          id: 'cmd-1',
          type: 'command',
          position: { x: 0, y: 0 },
          data: {
            label: 'PlayAudio',
            command: 'PlayAudio',
            playbackMode: 'input_timeout',
            timeout: 2400,
          },
        } as any}
        onUpdate={onUpdate}
      />
    );

    expect(screen.queryByText('Assigned Phone or Trunk Number')).not.toBeInTheDocument();
    expect(screen.getByText('Playback Mode')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Enable user input timeout' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('User Input Timeout (ms)')).toHaveValue(2400);

    fireEvent.click(screen.getByRole('switch', { name: 'Enable user input timeout' }));
    expect(onUpdate).toHaveBeenLastCalledWith({ playbackMode: 'loop', timeout: 2400 });

    fireEvent.change(screen.getByLabelText('User Input Timeout (ms)'), { target: { value: '5000' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ timeout: 5000 });
  });

  it('hides timeout input when play audio is in loop mode', () => {
    const onUpdate = vi.fn();

    render(
      <CommandProperties
        node={{
          id: 'cmd-1',
          type: 'command',
          position: { x: 0, y: 0 },
          data: {
            label: 'PlayAudio',
            command: 'PlayAudio',
            playbackMode: 'loop',
            timeout: 10000,
          },
        } as any}
        onUpdate={onUpdate}
      />
    );

    expect(screen.getByRole('switch', { name: 'Enable user input timeout' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByLabelText('User Input Timeout (ms)')).not.toBeInTheDocument();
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

  it('normalizes a legacy Number Pool assignment label to Phone Pool', () => {
    const onUpdate = vi.fn();
    flowState.nodes = [
      {
        id: 'pool-a',
        type: 'startPool',
        position: { x: 0, y: 0 },
        data: { label: 'Number Pool' },
      },
      {
        id: 'cmd-1',
        type: 'command',
        position: { x: 0, y: 0 },
        data: {
          label: 'MuteTransfer',
          command: 'MuteTransfer',
        },
      },
    ];
    flowState.edges = [{ id: 'e1', source: 'pool-a', target: 'cmd-1' }];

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

    expect(screen.getByText('Assigned Phone or Trunk Number')).toBeInTheDocument();
    expect(screen.getByText('Phone Pool')).toBeInTheDocument();
  });

  it('renders nothing for Ringing because its settings are inline on the node', () => {
    const onUpdate = vi.fn();

    const { container } = render(
      <CommandProperties
        node={{
          id: 'cmd-ringing',
          type: 'command',
          position: { x: 0, y: 0 },
          data: {
            label: 'Ringing',
            command: 'Ringing',
          },
        } as any}
        onUpdate={onUpdate}
      />
    );

    expect(container.firstChild).toBeNull();
    expect(screen.queryByText('Assigned Phone or Trunk Number')).not.toBeInTheDocument();
    expect(screen.queryByText('Early Media File')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select File' })).not.toBeInTheDocument();
  });
});
