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

    expect(screen.queryByText('Assigned SIP Number')).not.toBeInTheDocument();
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

  it('renders and updates response code for Respond commands', () => {
    const onUpdate = vi.fn();

    render(
      <CommandProperties
        node={{
          id: 'cmd-respond',
          type: 'command',
          position: { x: 0, y: 0 },
          data: {
            label: 'Respond',
            command: 'Respond',
            responseCode: 180,
          },
        } as any}
        onUpdate={onUpdate}
      />
    );

    expect(screen.getByText('Assigned SIP Number')).toBeInTheDocument();
    expect(screen.getByLabelText('Response Code')).toHaveValue(180);
    expect(screen.getByText('Allowed: provisional 100-199 or final reject 300-699.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Response Code'), { target: { value: '486' } });
    expect(onUpdate).toHaveBeenLastCalledWith({ responseCode: 486 });
  });
});
