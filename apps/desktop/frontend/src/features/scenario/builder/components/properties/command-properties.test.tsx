// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { chooseOption } from '@/test/choose-option';
import { SelectWAVFile } from '../../../../../../bindings/teleflow/internal/adapters/wails/binding/mediabinding';

import type { CommandNode } from '../../types/scenario';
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

let locale: 'en' | 'ko' = 'en';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale, messages: getTranslations(locale) }),
}));

vi.mock('../../../../../../bindings/teleflow/internal/adapters/wails/binding/mediabinding', () => ({
  SelectWAVFile: vi.fn(),
}));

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

function renderPlayAudio(data: Partial<CommandNode['data']> = {}) {
  let node: CommandNode = {
    id: 'cmd-1',
    type: 'command',
    position: { x: 0, y: 0 },
    data: { label: 'PlayAudio', command: 'PlayAudio', ...data },
  };

  const onUpdate = (update: Partial<CommandNode['data']>) => {
    node = { ...node, data: { ...node.data, ...update } };
    rerender(<CommandProperties node={node} onUpdate={onUpdate} />);
  };

  const { rerender } = render(<CommandProperties node={node} onUpdate={onUpdate} />);
  return () => node.data;
}

describe('CommandProperties', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    locale = 'en';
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

  it('opens legacy input timeouts as one pass without offering an obsolete mode or assignment fields', async () => {
    const getData = renderPlayAudio({ playbackMode: 'input_timeout', timeout: 2400, filePath: '/tmp/tone.wav' });
    const mode = screen.getByRole('combobox', { name: /playback mode/i });

    expect(mode).toHaveTextContent('Play once');
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    expect(screen.queryByText('Assigned Phone or Trunk Number')).not.toBeInTheDocument();

    fireEvent.keyDown(mode, { key: 'Enter' });
    const loop = await screen.findByRole('option', { name: 'Loop for a duration' });
    expect(screen.queryByRole('option', { name: /input timeout/i })).not.toBeInTheDocument();
    fireEvent.keyDown(loop, { key: 'Enter' });
    expect(screen.getByRole('spinbutton', { name: /loop duration/i })).toHaveValue(2400);
    expect(getData()).toMatchObject({ playbackMode: 'loop', filePath: '/tmp/tone.wav' });
  });

  it('measures RTP by default only while repeating and keeps a manual opt-out across modes', async () => {
    const getData = renderPlayAudio();
    const mode = screen.getByRole('combobox', { name: /playback mode/i });
    const measurement = screen.getByRole('checkbox', { name: /measure inbound RTP/i });
    expect(mode).toHaveTextContent('Play once');
    expect(measurement).not.toBeChecked();

    await chooseOption(mode, 'Loop until peer BYE');
    expect(mode).toHaveTextContent(/until peer BYE/i);
    expect(measurement).toBeChecked();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();

    await chooseOption(mode, 'Play once');
    expect(measurement).not.toBeChecked();
    await chooseOption(mode, 'Loop for a duration');
    expect(measurement).toBeChecked();
    fireEvent.click(measurement);
    await chooseOption(mode, 'Loop until peer BYE');
    expect(measurement).not.toBeChecked();
    expect(getData()).toMatchObject({ playbackMode: 'until_bye', measureRtp: false });
  });

  it('preserves the timeout and disables linked recovery from Korean playback controls', async () => {
    locale = 'ko';
    const getData = renderPlayAudio({ playbackMode: 'loop', timeout: 2200, autoRecoverRtp: true });
    const mode = screen.getByRole('combobox', { name: '재생 방식' });
    expect(mode).toHaveTextContent(/지정 시간/);
    await chooseOption(mode, /상대.*BYE/);
    expect(mode).toHaveTextContent(/상대.*BYE/);
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    const recovery = screen.getByRole('checkbox', { name: /RTP 자동 복구/ });
    expect(recovery).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: /수신 RTP 측정/ }));
    expect(recovery).not.toBeChecked();
    await chooseOption(mode, '지정 시간 동안 반복');
    expect(screen.getByRole('spinbutton', { name: /반복 시간/ })).toHaveValue(2200);
    expect(screen.getByRole('checkbox', { name: /수신 RTP 측정/ })).not.toBeChecked();
    expect(getData()).toMatchObject({ playbackMode: 'loop', timeout: 2200, measureRtp: false, autoRecoverRtp: false });
  });

  it('offers direct MP3 playback and keeps the chosen path instead of a temporary conversion', async () => {
    vi.mocked(SelectWAVFile).mockResolvedValueOnce('/tmp/welcome.MP3');
    const getData = renderPlayAudio({ measureRtp: true });
    expect(screen.getByText(/MP3/i)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Select File' }));
    await waitFor(() => expect(getData().filePath).toBe('/tmp/welcome.MP3'));
    expect(screen.getByText('welcome.MP3')).toBeVisible();
    expect(getData().measureRtp).toBe(true);
  });

  it('replaces a local WAV path with a built-in voice without changing playback settings', async () => {
    const getData = renderPlayAudio({ filePath: 'C:\\audio\\voice.wav', playbackMode: 'loop', measureRtp: true });
    const source = screen.getByRole('combobox', { name: /audio source/i });
    await chooseOption(source, /Korean greeting/i);

    expect(source).toHaveTextContent(/Korean greeting/i);
    expect(screen.getByText('안녕하세요. 음성 테스트입니다.')).toBeVisible();
    expect(getData()).toMatchObject({ builtinAudio: 'hello-ko', playbackMode: 'loop', measureRtp: true });
    expect(getData().filePath).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(getData().builtinAudio).toBeUndefined();
    expect(getData().filePath).toBeUndefined();
  });

  it('keeps the built-in voice on file dialog cancellation and replaces it only after choosing a PCM file', async () => {
    vi.mocked(SelectWAVFile).mockResolvedValueOnce('').mockResolvedValueOnce('/tmp/voice.pcm');
    const getData = renderPlayAudio({ builtinAudio: 'hello-en' });
    const selectFile = screen.getByRole('button', { name: 'Select File' });
    fireEvent.click(selectFile);
    await waitFor(() => expect(selectFile).toBeEnabled());
    expect(getData().builtinAudio).toBe('hello-en');
    expect(screen.getByText('Hello. This is a voice test.')).toBeVisible();

    fireEvent.click(selectFile);
    await waitFor(() => expect(getData().filePath).toBe('/tmp/voice.pcm'));
    expect(getData().builtinAudio).toBeUndefined();
    expect(screen.getByText('voice.pcm')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(getData().filePath).toBeUndefined();
    expect(getData().builtinAudio).toBeUndefined();
  });

  it('accepts whole loop durations from one millisecond to one day and hides the field for one pass', async () => {
    const getData = renderPlayAudio();
    const mode = screen.getByRole('combobox', { name: /playback mode/i });
    await chooseOption(mode, 'Loop for a duration');
    const duration = screen.getByRole('spinbutton', { name: /loop duration \(ms\)/i });
    expect(duration).toHaveValue(10000);

    fireEvent.change(duration, { target: { value: '1' } });
    expect(getData().timeout).toBe(1);
    fireEvent.change(duration, { target: { value: '86400000' } });
    expect(getData().timeout).toBe(86400000);
    for (const value of ['0', '-1', '100.5', '86400001']) {
      fireEvent.change(duration, { target: { value } });
      expect(getData().timeout).toBe(86400000);
    }
    await chooseOption(mode, 'Play once');
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    expect(getData().playbackMode).toBe('once');
  });

  it('enables inbound measurement when automatic RTP recovery is turned on', () => {
    const getData = renderPlayAudio();
    const recovery = screen.getByRole('checkbox', { name: /recover interrupted rtp/i });
    const measurement = screen.getByRole('checkbox', { name: /measure inbound rtp/i });

    expect(recovery).not.toBeChecked();
    expect(measurement).not.toBeChecked();

    fireEvent.click(recovery);

    expect(recovery).toBeChecked();
    expect(measurement).toBeChecked();
    expect(getData()).toMatchObject({ autoRecoverRtp: true, measureRtp: true });
  });

  it('keeps measuring inbound RTP when automatic recovery is turned off', () => {
    const getData = renderPlayAudio({ autoRecoverRtp: true, measureRtp: true });
    const recovery = screen.getByRole('checkbox', { name: /recover interrupted rtp/i });

    expect(recovery).toBeChecked();

    fireEvent.click(recovery);

    expect(recovery).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /measure inbound rtp/i })).toBeChecked();
    expect(getData().autoRecoverRtp).toBe(false);
  });

  it('clears automatic RTP recovery when inbound measurement is turned off', () => {
    const getData = renderPlayAudio({ autoRecoverRtp: true });
    const measurement = screen.getByRole('checkbox', { name: /measure inbound rtp/i });

    expect(measurement).toBeChecked();

    fireEvent.click(measurement);

    expect(measurement).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /recover interrupted rtp/i })).not.toBeChecked();
    expect(getData()).toMatchObject({ autoRecoverRtp: false, measureRtp: false });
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

  it('rejects a loopback WAN IP until it is replaced with a unicast address', () => {
    flowState.nodes[0] = {
      ...flowState.nodes[0],
      data: { label: 'Instance A', dn: '4300', register: true, natSipIp: '2001:db8::10' },
    };
    let node: CommandNode = {
      id: 'cmd-1',
      type: 'command',
      position: { x: 0, y: 0 },
      data: { label: 'Update WAN IP', command: 'UpdateWANIP' },
    };
    const onUpdate = (update: Partial<CommandNode['data']>) => {
      node = { ...node, data: { ...node.data, ...update } };
      rerender(<CommandProperties node={node} onUpdate={onUpdate} />);
    };
    const { rerender } = render(<CommandProperties node={node} onUpdate={onUpdate} />);

    const input = screen.getByRole('textbox', { name: 'New WAN IP' });
    expect(input).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(input, { target: { value: '::1' } });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(/loopback/i);

    fireEvent.change(input, { target: { value: '2001:db8::20' } });
    expect(input).not.toHaveAttribute('aria-invalid', 'true');
    expect(node.data.wanIp).toBe('2001:db8::20');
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

  it.each(['Ringing', 'Cancel'] as const)('exposes only the relevant %s controls and one SIP header editor', (command) => {
    render(
      <CommandProperties
        node={{
          id: 'cmd-1',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { label: command, command },
        }}
        onUpdate={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: /SIP headers/ })).toBeVisible();
    expect(screen.queryByText('Assigned Phone or Trunk Number')).not.toBeInTheDocument();
    if (command === 'Ringing') {
      expect(screen.getByRole('button', { name: 'Select File' })).toBeVisible();
      expect(screen.queryByRole('spinbutton')).toBeNull();
    } else {
      expect(screen.getByRole('spinbutton', { name: /Cancel timeout/i })).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Select File' })).toBeNull();
    }
  });
});
