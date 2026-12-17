// @vitest-environment jsdom

import { ReactFlowProvider } from '@xyflow/react';
import type { CommandNode as CommandStep, CommandNodeData } from '../../types/scenario';
import { PropertiesPanel } from '../properties-panel';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { chooseOption } from '@/test/choose-option';
import { SelectWAVFile } from '../../../../../../bindings/teleflow/internal/adapters/wails/binding/mediabinding';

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

const state = {
  locale: 'en' as 'en' | 'ko',
  updateNodeData: vi.fn(),
};

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: state.locale, messages: getTranslations(state.locale) }),
}));

vi.mock('../../store/flow-editor-context', () => ({
  useFlowEditorLoadedScenarioId: () => 'scenario-1',
  useFlowEditorActions: () => state,
  useFlowEditorValidationErrors: () => [],
  useFlowEditorNodes: () => [],
  useFlowEditorEdges: () => [],
}));

vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionNodeState: () => undefined, useExecutionStepProgress: () => undefined,
}));
vi.mock('../limit-handle', () => ({ LimitHandle: () => null }));

function step(command: CommandNodeData['command'], fields: Partial<CommandNodeData> = {}, id = 'call'): CommandStep {
  return { id, type: 'command', position: { x: 0, y: 0 }, data: { label: command, command, ...fields } };
}

function inspect(node: CommandStep) {
  const { rerender } = render(<PropertiesPanel node={node} />);
  return (fields: Partial<CommandNodeData>) =>
    rerender(<PropertiesPanel node={{ ...node, data: { ...node.data, ...fields } }} />);
}

function card({ id, data }: CommandStep) {
  return <ReactFlowProvider><CommandNode id={id} type="command" selected dragging={false}
    draggable selectable deletable isConnectable positionAbsoluteX={0} positionAbsoluteY={0} zIndex={0} data={data} /></ReactFlowProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.locale = 'en';
});

describe('Command properties', () => {

  it('keeps SIP drafts out of the canvas on cancel and Escape, restoring the previous values and focus', async () => {
    const onCanvasKey = vi.fn();
    const onCanvasClick = vi.fn();
    const node = step('MakeCall', { sipHeaders: [{ name: 'X-Trace-ID', value: 'original' }] });
    render(<div onKeyDown={onCanvasKey} onClick={onCanvasClick}><PropertiesPanel node={node} /></div>);
    const trigger = screen.getByRole('button', { name: /SIP headers.*1/ });
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toHaveTextContent(/INVITE/);
    fireEvent.change(screen.getByLabelText('Value 1'), { target: { value: 'local' } });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Add header' }), { key: 'Delete' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(trigger).toHaveFocus());
    fireEvent.click(trigger);
    expect(screen.getByLabelText('Value 1')).toHaveValue('original');
    fireEvent.click(screen.getByRole('button', { name: 'Delete header 1' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onCanvasKey).not.toHaveBeenCalled();
    expect(onCanvasClick).not.toHaveBeenCalled();
    expect(state.updateNodeData).not.toHaveBeenCalled();
  });

  it('applies ordered duplicate headers in a single edit and only previews enabled values', () => {
    const node = step('BlindTransfer', { sipHeaders: [
      { name: 'X-Trace-ID', value: 'second' },
      { name: 'Diversion', value: 'held', enabled: false },
    ] }, 'refer');
    inspect(node);
    fireEvent.click(screen.getByRole('button', { name: /SIP headers.*1/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('REFER');
    fireEvent.click(screen.getByRole('button', { name: 'X-Trace-ID' }));
    expect(screen.getByLabelText('Value 3')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Value 3'), { target: { value: ' {{trace}} ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move header 3 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move header 1 down' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Enable header 3' }));
    expect(screen.getByRole('region', { name: 'Preview' })).toHaveTextContent('Diversion: held');
    fireEvent.click(screen.getByRole('switch', { name: 'Enable header 3' }));
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(preview).toHaveTextContent(/X-Trace-ID: \{\{trace\}\}\s+X-Trace-ID: second/);
    expect(preview).not.toHaveTextContent('held');
    expect(state.updateNodeData).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(state.updateNodeData).toHaveBeenCalledExactlyOnceWith('refer', { sipHeaders: [
      { name: 'X-Trace-ID', value: '{{trace}}', enabled: true },
      { name: 'X-Trace-ID', value: 'second', enabled: true },
      { name: 'Diversion', value: 'held', enabled: false },
    ] });
    expect(node.data.sipHeaders?.[0].value).toBe('second');
  });

  it('blocks managed names and multi-line data even when switched off, without echoing them in preview', () => {
    inspect(step('Release', {}, 'bye'));
    fireEvent.click(screen.getByRole('button', { name: /SIP headers.*0/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add header' }));
    const name = screen.getByLabelText('Header name 1');
    const value = screen.getByLabelText('Value 1');
    const apply = screen.getByRole('button', { name: 'Apply' });
    expect(name).toHaveFocus();
    fireEvent.change(name, { target: { value: ' ViA ' } });
    fireEvent.change(value, { target: { value: 'sample' } });
    expect(name).toBeInvalid();
    expect(apply).toBeDisabled();
    fireEvent.change(name, { target: { value: ' X-Test ' } });
    expect(screen.getByRole('region', { name: 'Preview' })).toHaveTextContent('X-Test: sample');
    fireEvent.change(value, { target: { value: 'sample\r\nFrom: injected' } });
    expect(value).toBeInvalid();
    expect(screen.queryByRole('region', { name: 'Preview' })).toBeNull();
    fireEvent.click(screen.getByRole('switch'));
    expect(apply).toBeDisabled();
    fireEvent.change(value, { target: { value: '' } });
    fireEvent.click(apply);
    expect(state.updateNodeData).toHaveBeenCalledExactlyOnceWith('bye', { sipHeaders: [{ name: 'X-Test', value: '', enabled: false }] });
  });

  it('shows the selected rejection response in Korean and can remove the last saved header', () => {
    state.locale = 'ko';
    inspect(step('Reject', { responseCode: 486, sipHeaders: [{ name: 'Alert-Info', value: 'busy' }] }, 'reject'));
    fireEvent.click(screen.getByRole('button', { name: /SIP 헤더.*1/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent(/응답.*486 Busy Here/);
    fireEvent.click(screen.getByRole('button', { name: '헤더 1 삭제' }));
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    expect(state.updateNodeData).toHaveBeenCalledExactlyOnceWith('reject', { sipHeaders: undefined });
  });

  it('edits the pending outbound INVITE and cancellation deadline without a rejection code', () => {
    const change = inspect(step('Cancel', { callId: 'outbound', timeout: 1200 }, 'cancel-2'));
    expect(screen.getByText(/pending INVITE/)).toBeVisible();
    expect(screen.queryByLabelText('Response Code')).toBeNull();
    const call = screen.getByRole('textbox', { name: /Cancel call ID/i });
    expect(call).toHaveValue('outbound');
    fireEvent.change(call, { target: { value: 'other-leg' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cancel-2', { callId: 'other-leg' });
    const timeout = screen.getByRole('spinbutton', { name: /Cancel timeout \(ms\)/i });
    expect(timeout).toHaveValue(1200);
    fireEvent.change(timeout, { target: { value: '2750' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cancel-2', { timeout: 2750 });
    fireEvent.change(timeout, { target: { value: '' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('cancel-2', { timeout: undefined });
    change({ timeout: undefined });
    expect(timeout).toHaveValue(5000);
    change({ timeout: 60001 });
    expect(timeout).toBeInvalid();
  });

  it('keeps the command name but localizes the pending INVITE and timer in Korean', () => {
    state.locale = 'ko';
    inspect(step('Cancel', { label: 'Cancel pending INVITE' }));
    expect(screen.getByText('Cancel')).toBeVisible();
    expect(screen.getByText(/INVITE.*취소/)).toBeVisible();
    expect(screen.getByRole('spinbutton', { name: /제한 시간/ })).toBeVisible();
  });

  it.each(['MakeCall', 'Answer'] as const)('lets a saved %s call re-enable RTP alerts', command => {
    inspect(step(command, { warnRtp: false }));
    const alert = screen.getByLabelText('Warn on missing RTP');
    expect(alert).not.toBeChecked();
    fireEvent.click(alert);
    expect(state.updateNodeData).toHaveBeenCalledWith('call', { warnRtp: true });
  });

  it('edits the Answer trigger and shows a timeout only when appropriate', async () => {
    const change = inspect(step('Answer', {}, 'answer'));
    const trigger = screen.getByRole('combobox', { name: 'Answer when' });
    expect(trigger).toHaveTextContent('Automatic');
    expect(screen.getByLabelText('Answer timeout (ms)')).toHaveValue(10000);
    await chooseOption(trigger, 'Immediately');
    expect(state.updateNodeData).toHaveBeenLastCalledWith('answer', { answerTrigger: 'immediate' });
    change({ answerTrigger: 'immediate' });
    expect(screen.queryByLabelText('Answer timeout (ms)')).not.toBeInTheDocument();
    await chooseOption(trigger, /NOTIFY Event: talk/);
    expect(state.updateNodeData).toHaveBeenLastCalledWith('answer', { answerTrigger: 'notify-talk' });
    change({ answerTrigger: 'notify-talk' });
    expect(screen.getByLabelText('Answer timeout (ms)')).toHaveValue(10000);
    fireEvent.change(screen.getByLabelText('Answer timeout (ms)'), { target: { value: '2500' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('answer', { timeout: 2500 });
    await chooseOption(trigger, 'When INVITE requests auto-answer');
    expect(state.updateNodeData).toHaveBeenLastCalledWith('answer', { answerTrigger: 'auto-answer-header' });
    await chooseOption(trigger, 'Automatic');
    expect(state.updateNodeData).toHaveBeenLastCalledWith('answer', { answerTrigger: '' });
  });

  it('keeps the custom title and SIP answer trigger when switching to Korean', async () => {
    const change = inspect(step('Answer', { label: 'Desk 42', answerTrigger: 'notify-talk', timeout: 2500 }, 'answer'));
    expect(screen.getByLabelText('Answer when')).toHaveTextContent(/NOTIFY Event: talk/);
    state.locale = 'ko';
    change({});
    expect(screen.getByText('Desk 42')).toBeVisible();
    const trigger = screen.getByRole('combobox', { name: /응답 시점/ });
    expect(trigger).toHaveTextContent(/NOTIFY.*talk 수신 시/);
    expect(screen.getByRole('spinbutton', { name: /제한 시간/ })).toHaveValue(2500);
    await chooseOption(trigger, 'INVITE에서 자동 응답을 요청할 때');
    expect(state.updateNodeData).toHaveBeenCalledExactlyOnceWith('answer', { answerTrigger: 'auto-answer-header' });
  });

  it('edits the standalone REFER recipient, destination and deadline independently', () => {
    inspect(step('ReferCall', { referRecipient: '200', number: '300' }, 'refer'));
    expect(screen.getByLabelText('REFER recipient')).toHaveValue('200');
    expect(screen.getByLabelText('Dial destination')).toHaveValue('300');
    expect(screen.getByLabelText('REFER timeout (ms)')).toHaveValue(10000);
    fireEvent.change(screen.getByLabelText('REFER recipient'), { target: { value: '201' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('refer', { referRecipient: '201' });
    fireEvent.change(screen.getByLabelText('Dial destination'), { target: { value: '301' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('refer', { number: '301' });
    fireEvent.change(screen.getByLabelText('REFER timeout (ms)'), { target: { value: '1500' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('refer', { timeout: 1500 });
  });

  it('sets the allowed dial destination and new call slot for inbound REFER', () => {
    inspect(step('AcceptRefer', { number: '300' }, 'accept'));
    expect(screen.queryByLabelText('REFER recipient')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Allowed dial destination')).toHaveValue('300');
    fireEvent.click(screen.getByRole('button', { name: /SIP headers/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('INVITE');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.change(screen.getByLabelText('Allowed dial destination'), { target: { value: '301' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('accept', { number: '301' });
    fireEvent.change(screen.getByLabelText('New call ID'), { target: { value: 'forwarded' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('accept', { callId: 'forwarded' });
  });

  it.each([
    ['MakeCall', { targetUri: 'sip:200@example.com' }],
    ['BlindTransfer', { targetUser: '200', targetHost: 'pbx.example.com' }],
  ] as const)('replaces a legacy %s destination without leaving the old target fields', (command, legacy) => {
    inspect(step(command, legacy));
    const number = screen.getByLabelText(`${command} number`);
    expect(number).toHaveValue('200');
    fireEvent.change(number, { target: { value: '4300_1' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('call', {
      number: '4300_1', targetUri: undefined, targetUser: undefined, targetHost: undefined,
    });
  });

  it('edits DTMF transport and interval while preserving partially typed placeholders', async () => {
    inspect(step('SendDTMF', { digits: '12', intervalMs: 120 }));
    const input = screen.getByLabelText('SendDTMF digits');
    expect(input).toHaveValue('12');
    expect(input).toHaveAccessibleDescription(/max 20 digits/);
    const interval = screen.getByLabelText('SendDTMF interval');
    expect(interval).toHaveValue(120);
    expect(interval).toHaveAccessibleDescription(/min: 50ms/);
    const transport = screen.getByLabelText('SendDTMF transport');
    expect(transport).toHaveTextContent('RTP telephone-event');
    await chooseOption(transport, 'In-band audio (G.711)');
    expect(state.updateNodeData).toHaveBeenLastCalledWith('call', { dtmfMode: 'inband' });
    fireEvent.change(input, { target: { value: '9z#d' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('call', { digits: '9#D' });
    fireEvent.change(interval, { target: { value: '25' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('call', { intervalMs: 50 });
    for (const value of ['{', '{{', '{{p', '{{pi', '{{pin', '{{pin}', '{{pin}}', '{{pin}}#']) {
      fireEvent.change(input, { target: { value } });
      expect(state.updateNodeData).toHaveBeenLastCalledWith('call', { digits: value });
    }
    fireEvent.change(input, { target: { value: 'z{{pin}}#d!' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('call', { digits: '{{pin}}#D' });
  });

  it('replaces a Ringing file with a built-in voice and can return to no early media', async () => {
    state.locale = 'ko';
    const change = inspect(step('Ringing', { filePath: '/tmp/ring.wav' }));
    const source = screen.getByRole('combobox', { name: /얼리 미디어/ });
    await chooseOption(source, /한국어 숫자/);
    expect(state.updateNodeData).toHaveBeenLastCalledWith('call', { builtinAudio: 'count-ko', filePath: undefined });
    change({ builtinAudio: 'count-ko', filePath: undefined });
    expect(source).toHaveTextContent(/한국어 숫자/);
    expect(screen.getByText('하나, 둘, 셋, 넷, 다섯')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '선택 해제' }));
    expect(state.updateNodeData).toHaveBeenLastCalledWith('call', { builtinAudio: undefined, filePath: undefined });
  });

  it('selects and clears an early media file from Ringing properties', async () => {
    vi.mocked(SelectWAVFile).mockResolvedValueOnce('/tmp/early-media.wav');
    const change = inspect(step('Ringing'));
    fireEvent.click(screen.getByRole('button', { name: 'Select File' }));
    await waitFor(() => expect(state.updateNodeData).toHaveBeenLastCalledWith('call', { filePath: '/tmp/early-media.wav', builtinAudio: undefined }));
    change({ filePath: '/tmp/early-media.wav' });
    expect(screen.getByRole('button', { name: 'Change' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(state.updateNodeData).toHaveBeenLastCalledWith('call', { filePath: undefined, builtinAudio: undefined });
  });

  it('keeps partial response codes local and never carries a draft into another rejection', () => {
    const node = step('Reject', { responseCode: 486 });
    const { rerender } = render(<PropertiesPanel node={node} />);
    const input = screen.getByLabelText('Response Code');
    expect(input).toHaveValue('486 Busy Here');
    expect(input).toHaveAttribute('role', 'combobox');
    expect(input).toHaveAttribute('aria-autocomplete', 'list');
    fireEvent.change(input, { target: { value: '48' } });
    expect(state.updateNodeData).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '480' } });
    expect(state.updateNodeData).toHaveBeenLastCalledWith('call', { responseCode: 480 });
    const legacy = step('Respond' as CommandNodeData['command'], { responseCode: 603 }, 'legacy');
    rerender(<PropertiesPanel node={legacy} />);
    expect(screen.getByText('Reject')).toBeVisible();
    expect(screen.queryByText('Respond')).toBeNull();
    expect(screen.getByLabelText('Response Code')).toHaveValue('603 Decline');
  });
});

describe('CommandNode summary', () => {
  it('shows the legacy destination, not a number editor or a header trigger even when selected', () => {
    render(card(step('MakeCall', { targetUri: 'sip:200@example.com' })));
    expect(screen.getByText('200')).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the audio file name and relevant loop duration without mounting a picker', () => {
    const { rerender } = render(card(step('PlayAudio', { filePath: 'C:\\temp\\tone.wav', playbackMode: 'loop', timeout: 3200 })));
    expect(screen.getByText('tone.wav')).toBeVisible();
    expect(screen.getByText(/Loop.*3\.2 s/)).toBeVisible();
    rerender(card(step('PlayAudio', { playbackMode: 'loop' })));
    expect(screen.getByText(/Loop.*10 s/)).toBeVisible();
    rerender(card(step('Ringing', { filePath: '/tmp/ringback.wav' })));
    expect(screen.getByText('ringback.wav')).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it.each([
    ['input_timeout', /once/i],
    ['once', /once/i],
    ['until_bye', /peer BYE/i],
  ] as const)('does not show an ignored time limit for %s playback', (playbackMode, summary) => {
    render(card(step('PlayAudio', { playbackMode, timeout: 4200 })));
    expect(screen.getByText(summary)).toBeVisible();
    expect(screen.queryByText(/4\.2 s|4200/)).toBeNull();
  });

  it('shows a localized voice name instead of its stored id', () => {
    state.locale = 'ko';
    render(card(step('PlayAudio', { builtinAudio: 'hello-en' })));
    expect(screen.getByText('영어 인사말')).toBeVisible();
    expect(screen.getByText('한 번 재생')).toBeVisible();
  });
});
