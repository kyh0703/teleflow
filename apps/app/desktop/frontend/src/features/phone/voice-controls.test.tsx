import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { startDeviceAudio } from './device-audio';
import { usePhone, type Line } from './phone-session';
import { VoiceProvider, VoiceControls } from './voice-controls';

vi.mock('./device-audio', () => ({ startDeviceAudio: vi.fn() }));
const first: Line = { instanceId: '4000', sipCallId: 'call-a', peer: '5000', phase: 'connected', error: '' };
const other: Line = { ...first, instanceId: '6000', sipCallId: 'call-b' };
const audio = vi.mocked(startDeviceAudio);
const view = (id?: string) => (
  <QueryClientProvider client={queryClient}>
    <I18nProvider>
      <VoiceProvider>{id && <VoiceControls id={id} />}</VoiceProvider>
    </I18nProvider>
  </QueryClientProvider>
);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const start = 'Enable microphone and speaker';
function connect() {
  usePhone.setState({ lines: { '4000': first, '6000': other } });
  return render(view('4000'));
}
afterEach(() => {
  audio.mockReset();
  usePhone.setState({ lines: {}, selected: '' });
});

it('keeps voice on the approved call when switching pages and lines, revoking on replacement', async () => {
  const close = vi.fn(async () => {});
  audio.mockResolvedValue(close);
  const ui = connect();
  click(start);
  await screen.findByText('Microphone enabled');
  ui.rerender(view());
  ui.rerender(view('6000'));
  expect(screen.getByText('Microphone off')).toBeVisible();
  expect(close).not.toHaveBeenCalled();
  expect(audio).toHaveBeenCalledOnce();
  ui.rerender(view('4000'));
  expect(screen.getByText('Microphone enabled')).toBeVisible();
  act(() => usePhone.setState({ lines: { '4000': { ...first, sipCallId: 'new-call' } } }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(screen.getByText('Microphone off')).toBeVisible();
  expect(audio).toHaveBeenCalledOnce();
});
it('preserves mute across hold without taking the devices away from another call', async () => {
  const stop = vi.fn(async () => {});
  audio.mockResolvedValue(stop);
  const ui = connect();
  click(start);
  await screen.findByText('Microphone enabled');
  click('Mute');
  await screen.findByText('Speaker enabled');
  const hold = () => act(() => usePhone.setState({ lines: { '4000': { ...first, phase: 'held' }, '6000': other } }));
  const resume = () => act(() => usePhone.setState({ lines: { '4000': first, '6000': other } }));
  hold();
  resume();
  await waitFor(() => expect(audio).toHaveBeenCalledTimes(3));
  expect(audio.mock.calls[2].slice(0, 4)).toEqual(['4000', 'call-a', false, true]);
  await screen.findByText('Speaker enabled');
  hold();
  ui.rerender(view('6000'));
  click(start);
  await screen.findByText('Microphone enabled');
  resume();
  expect(audio).toHaveBeenCalledTimes(4);
  expect(screen.getByText('Microphone enabled')).toBeVisible();
});

it('restores independent audio settings for two held calls in either order', async () => {
  audio.mockImplementation(async () => vi.fn(async () => {}));
  const ui = connect();
  const heldA: Line = { ...first, phase: 'held' };
  const heldB: Line = { ...other, phase: 'held' };
  const update = (a: Line, b: Line, selected: string) =>
    act(() => usePhone.setState({ selected, lines: { '4000': a, '6000': b } }));
  click(start);
  await screen.findByText('Microphone enabled');
  click('Mute');
  await screen.findByText('Microphone off');
  update(heldA, other, '6000');
  ui.rerender(view('6000'));
  click(start);
  await screen.findByText('Speaker enabled');
  click('Speaker off');
  await screen.findByText('Speaker disabled');
  update(heldA, heldB, '4000');
  ui.rerender(view('4000'));
  update(first, heldB, '4000');
  await screen.findByText('Speaker enabled');
  expect(screen.getByText('Microphone off')).toBeVisible();
  update(heldA, heldB, '6000');
  ui.rerender(view('6000'));
  update(heldA, other, '6000');
  await screen.findByText('Microphone enabled');
  expect(screen.getByText('Speaker disabled')).toBeVisible();
});

it('cancels permission on hold and releases late media without enabling the next call', async () => {
  const late = Promise.withResolvers<() => Promise<void>>();
  const close = vi.fn(async () => {});
  audio.mockReturnValueOnce(late.promise);
  const ui = connect();
  click(start);
  await waitFor(() => expect(audio).toHaveBeenCalledOnce());
  ui.rerender(view());
  act(() => usePhone.setState({ lines: { '4000': { ...first, phase: 'held' } } }));
  expect(audio.mock.calls[0][4]?.aborted).toBe(true);
  await act(async () => late.resolve(close));
  expect(close).toHaveBeenCalledOnce();
});
it('does not retry permission automatically and releases the microphone before speaker-only mode', async () => {
  const closeMic = vi.fn(async () => {}),
    closeSpeaker = vi.fn(async () => {});
  audio
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce(closeMic)
    .mockResolvedValueOnce(closeSpeaker);
  const ui = connect();
  expect(audio).not.toHaveBeenCalled();
  click(start);
  expect(await screen.findByRole('alert')).toHaveTextContent('permissions');
  expect(audio).toHaveBeenCalledTimes(1);
  click(start);
  await screen.findByText('Microphone enabled');
  click('Mute');
  await waitFor(() =>
    expect(audio).toHaveBeenLastCalledWith(
      '4000',
      'call-a',
      false,
      true,
      expect.any(AbortSignal),
      expect.any(Function),
      undefined,
    ),
  );
  expect(closeMic).toHaveBeenCalledOnce();
  ui.unmount();
  expect(closeSpeaker).toHaveBeenCalledOnce();
});
