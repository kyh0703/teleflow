import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { nextTraffic, trafficKey } from '@/features/execution/lib/rtp-traffic';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { LineControls } from './line-controls';
import { usePhone, type Line } from './phone-session';
import { chooseOption } from '@/test/choose-option';
import { VoiceProvider } from './voice-controls';
import { prepareDeviceAudio, startDeviceAudio } from './device-audio';

vi.mock('./device-audio', () => ({ prepareDeviceAudio: vi.fn(), startDeviceAudio: vi.fn() }));
const prepare = vi.mocked(prepareDeviceAudio);
const enable = vi.mocked(startDeviceAudio);

const { send, command } = vi.hoisted(() => ({ send: vi.fn(), command: vi.fn() }));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  SendLiveDTMF: send,
  PhoneCommand: command,
}));

const call: Line = { instanceId: '4000', sipCallId: 'call-a', peer: '5000', phase: 'connected', error: '' };
function view(line: Line) {
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <VoiceProvider>
          <LineControls line={line} index={0} onListen={vi.fn()} />
        </VoiceProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  send.mockReset();
  command.mockReset();
  prepare.mockReset();
  enable.mockReset();
  usePhone.setState({ lines: {} });
  useExecutionStore.getState().actions.reset();
});

it.each(['dial', 'answer'])('checks devices before %s and only transmits on connection', async action => {
  const line: Line = action === 'dial' ? { ...call, phase: 'ready', peer: '', sipCallId: '' } : { ...call, phase: 'incoming' };
  usePhone.setState({ selected: '4000', lines: { '4000': line } });
  const permission = Promise.withResolvers<Awaited<ReturnType<typeof prepareDeviceAudio>>>();
  prepare.mockReturnValueOnce(permission.promise);
  const stop = vi.fn(async () => {});
  enable.mockResolvedValue(stop);
  render(view(line));
  expect(prepare).not.toHaveBeenCalled();
  if (action === 'dial') fireEvent.change(screen.getByLabelText('Destination'), { target: { value: '5000' } });
  fireEvent.click(screen.getByRole('button', { name: action === 'dial' ? 'Call' : 'Answer' }));
  await waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  expect(command).not.toHaveBeenCalled();
  const devices = { close: vi.fn(), context: {} as AudioContext, stream: {} as MediaStream };
  await act(async () => permission.resolve(devices));
  await waitFor(() => expect(command).toHaveBeenCalledWith('4000', action, action === 'dial' ? '5000' : ''));
  expect(enable).not.toHaveBeenCalled();
  act(() => usePhone.setState({ lines: { '4000': call } }));
  await waitFor(() => expect(enable).toHaveBeenCalledWith('4000', 'call-a', true, true, expect.any(AbortSignal), expect.any(Function), devices));
  act(() => usePhone.setState({ lines: {} }));
  await waitFor(() => expect(stop).toHaveBeenCalledOnce());
});

it('requires an explicit choice after a denied permission and can continue without devices', async () => {
  const line: Line = { ...call, phase: 'incoming' };
  usePhone.setState({ selected: '4000', lines: { '4000': line } });
  prepare.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
  render(view(line));
  fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
  expect(command).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Continue without devices' }));
  await waitFor(() => expect(command).toHaveBeenCalledWith('4000', 'answer', ''));
  act(() => usePhone.setState({ lines: { '4000': call } }));
  expect(enable).not.toHaveBeenCalled();
});

it('discards a late permission grant when the ringing call is replaced', async () => {
  const line: Line = { ...call, phase: 'incoming' };
  usePhone.setState({ selected: '4000', lines: { '4000': line } });
  const permission = Promise.withResolvers<Awaited<ReturnType<typeof prepareDeviceAudio>>>();
  prepare.mockReturnValueOnce(permission.promise);
  render(view(line));
  fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
  await waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  act(() => usePhone.setState({ lines: { '4000': { ...line, sipCallId: 'replacement' } } }));
  const close = vi.fn();
  await act(async () => permission.resolve({ close, context: {} as AudioContext, stream: {} as MediaStream }));
  expect(close).toHaveBeenCalledOnce();
  expect(command).not.toHaveBeenCalled();
});

it('drains microphone frames before hangup and never ends a replacement call', async () => {
  const drained = Promise.withResolvers<void>();
  const stop = vi.fn(() => drained.promise);
  enable.mockResolvedValue(stop);
  usePhone.setState({ selected: '4000', lines: { '4000': call } });
  render(view(call));
  fireEvent.click(screen.getByRole('button', { name: 'Enable microphone and speaker' }));
  await screen.findByText('Microphone enabled');
  fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
  await waitFor(() => expect(stop).toHaveBeenCalledOnce());
  expect(command).not.toHaveBeenCalled();
  act(() => usePhone.setState({ lines: { '4000': { ...call, sipCallId: 'next' } } }));
  await act(async () => drained.resolve());
  expect(command).not.toHaveBeenCalled();
});

it('keeps a drafted outbound number out of REFER when an incoming call interrupts dialing', () => {
  const ui = render(view({ ...call, phase: 'ready', peer: '', sipCallId: '' }));
  fireEvent.change(screen.getByLabelText('Destination'), { target: { value: '7100' } });
  ui.rerender(view({ ...call, phase: 'incoming' }));
  expect(screen.getByRole('button', { name: 'Answer' })).toBeEnabled();
  ui.rerender(view(call));
  fireEvent.click(screen.getByText('Blind transfer'));
  expect(screen.getByLabelText('Transfer number')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'REFER' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Transfer number'), { target: { value: '7200' } });
  ui.rerender(view({ ...call, phase: 'ended' }));
  expect(screen.getByLabelText('Destination')).toHaveValue('7100');
  expect(command).not.toHaveBeenCalled();
});

it('counts only confirmed DTMF sends and isolates feedback by transport and call', async () => {
  const pending = Promise.withResolvers<void>();
  send.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce(undefined);
  const ui = render(view(call));
  const tone = screen.getByRole('button', { name: 'DTMF 7' });
  const feedback = () => screen.getByRole('status', { name: 'DTMF TX' });
  fireEvent.click(tone);
  await waitFor(() => expect(tone).toBeDisabled());
  expect(feedback()).toHaveTextContent('TX 0');
  expect(feedback()).toHaveAttribute('aria-busy', 'true');
  await act(async () => pending.resolve());
  await waitFor(() => expect(feedback()).toHaveTextContent('TX 1'));
  fireEvent.click(tone);
  await waitFor(() => expect(feedback()).toHaveTextContent(/failed/i));
  expect(feedback()).toHaveTextContent('TX 1');
  await chooseOption(screen.getByRole('combobox', { name: 'DTMF' }), 'SIP INFO');
  expect(feedback()).toHaveTextContent('TX 0');
  fireEvent.click(tone);
  await waitFor(() => expect(feedback()).toHaveTextContent('TX 1'));
  expect(send).toHaveBeenLastCalledWith('4000', 'call-a', '7', 'sip-info');
  ui.rerender(view({ ...call, sipCallId: 'call-b' }));
  expect(feedback()).toHaveTextContent('TX 0');
});

it('shows packet counts for the selected call without reporting unmonitored RX as zero', () => {
  const track = nextTraffic(undefined, {
    ...call, timestamp: 1000, sent: 42, received: 0, rxEnabled: false, rxActive: false, final: false,
  });
  useExecutionStore.setState({ rtpTraffic: { [trafficKey('4000', 'call-a')]: track } });
  const ui = render(view(call));
  expect(screen.getByText('TX 42')).toBeVisible();
  expect(screen.getByText('RX —')).toBeVisible();
  ui.rerender(view({ ...call, sipCallId: 'call-b' }));
  expect(screen.queryByText('TX 42')).not.toBeInTheDocument();
});
