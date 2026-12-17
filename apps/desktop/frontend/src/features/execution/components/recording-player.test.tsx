import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { RecordingPlayer } from './recording-player';
import { seekSlider } from './seek-slider.test-utils';

const recording = { url: '/call-audio/one.wav', label: '4000' };

beforeEach(() => {
  vi.stubGlobal('fetch', async (url: string) => ['/call-audio/one.wav?peaks=1', '/call-audio/two.wav?peaks=1'].includes(url)
    ? Response.json({ rx: [0, 1, 0.4], tx: [0.75, 0, 0.1], duration: 12.5 })
    : new Response(null, { status: 404 }));
});

afterEach(() => vi.unstubAllGlobals());

function media() {
  const audio = screen.getByLabelText<HTMLAudioElement>('4000 Play call recording');
  let paused = true;
  Object.defineProperty(audio, 'paused', { get: () => paused });
  audio.play = async () => {
    paused = false;
    audio.dispatchEvent(new Event('play'));
  };
  audio.pause = () => {
    paused = true;
    audio.dispatchEvent(new Event('pause'));
  };
  return audio;
}

function load(audio: HTMLAudioElement) {
  Object.defineProperties(audio, {
    duration: { value: 12.5 },
    readyState: { value: HTMLMediaElement.HAVE_METADATA },
  });
  fireEvent.loadedMetadata(audio);
}

it('seeks on the waveform without autoplay and tracks the audio clock during playback', async () => {
  render(<RecordingPlayer {...recording} compact />, { wrapper: I18nProvider });
  const audio = media();
  const slider = await screen.findByRole('slider', { name: 'Seek recording' });
  expect(slider).toHaveAttribute('aria-valuemax', '12.5');
  load(audio);
  seekSlider(slider, 0.26);
  expect(audio.currentTime).toBe(3.25);
  expect(audio.paused).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  audio.currentTime = 7.75;
  fireEvent.timeUpdate(audio);
  expect(slider).toHaveAttribute('aria-valuenow', '7.75');
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  expect(audio.paused).toBe(true);
});

it('seeks within the recording to markers on the selected channel while preserving playback', async () => {
  render(<RecordingPlayer {...recording} startedAt={5000} markers={[
    { at: 4200, side: 'rx', kind: 'duplicate' }, { at: 18000, side: 'rx', kind: 'duplicate' },
    { at: 7345, side: 'rx', kind: 'gap', seq: 65535, durationMs: 40, count: 2 },
    { at: 9500, side: 'tx', kind: 'dtmfEnd', durationMs: 140 },
  ]} />, { wrapper: I18nProvider });
  const audio = media();
  load(audio);
  const gap = await screen.findByRole('button', { name: /RX.*gap.*65535.*40 ms/i });
  expect(screen.queryByRole('button', { name: /duplicate/i })).toBeNull();
  fireEvent.click(gap);
  expect(audio.currentTime).toBe(2.345);
  expect(audio.paused).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'TX' }));
  load(audio);
  expect(screen.queryByRole('button', { name: /RX.*gap/i })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  const tone = /TX.*DTMF end.*140 ms/;
  fireEvent.click(screen.getByRole('button', { name: tone }));
  expect(audio.currentTime).toBe(4.5);
  expect(audio.paused).toBe(false);
  const jump = screen.getByRole('combobox', { name: 'Jump to RTP event' });
  for (const elapsed of [6, 8]) {
    audio.currentTime = elapsed;
    fireEvent.timeUpdate(audio);
    await chooseOption(jump, tone);
    expect(audio.currentTime).toBe(4.5);
    expect(audio.paused).toBe(false);
  }
});

it('allows a precise seek without autoplay when audio is ready but waveform generation fails', async () => {
  vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }));
  render(<RecordingPlayer {...recording} compact />, { wrapper: I18nProvider });
  const audio = media();
  load(audio);
  expect(await screen.findByText('Waveform unavailable')).toBeVisible();
  seekSlider(screen.getByRole('slider', { name: 'Seek recording' }), 0.7);
  expect(audio.currentTime).toBe(8.75);
  expect(audio.paused).toBe(true);
});

it('keeps the precise play position, speed and pause state when loading another channel', async () => {
  render(<RecordingPlayer {...recording} />, { wrapper: I18nProvider });
  const audio = media();
  await screen.findByRole('slider');
  load(audio);
  await chooseOption(screen.getByRole('combobox', { name: 'Playback speed' }), '1.5×');
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  audio.currentTime = 6.125;
  fireEvent.click(screen.getByRole('button', { name: 'RX' }));
  expect(audio).toHaveAttribute('src', '/call-audio/one.wav?channel=rx');
  audio.pause();
  audio.currentTime = 0;
  audio.playbackRate = 1;
  load(audio);
  expect(audio.currentTime).toBe(6.125);
  expect(audio.playbackRate).toBe(1.5);
  expect(audio.paused).toBe(false);
  expect(screen.getByRole('link', { name: /RX/ })).toHaveAttribute('href', '/call-audio/one.wav?channel=rx&download=1');
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  fireEvent.click(screen.getByRole('button', { name: 'TX' }));
  audio.currentTime = 0;
  load(audio);
  expect(audio).toHaveAttribute('src', '/call-audio/one.wav?channel=tx');
  expect(audio.currentTime).toBe(6.125);
  expect(audio.paused).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Stereo' }));
  expect(audio).toHaveAttribute('src', '/call-audio/one.wav');
  expect(screen.getByRole('link')).toHaveAttribute('href', '/call-audio/one.wav?download=1');
  expect(screen.getByRole('link')).toHaveAttribute('download');
});

it('plays a pending SIP seek and replays the same instant only on a new request', async () => {
  const view = render(<RecordingPlayer {...recording} />, { wrapper: I18nProvider });
  const audio = media();
  const seek = { seconds: 2.875 };
  view.rerender(<RecordingPlayer {...recording} seek={seek} />);
  load(audio);
  await screen.findByRole('slider');
  expect(audio.currentTime).toBe(2.875);
  expect(audio.paused).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  audio.currentTime = 5;
  view.rerender(<RecordingPlayer {...recording} seek={seek} compact />);
  expect(audio.currentTime).toBe(5);
  expect(audio.paused).toBe(true);
  view.rerender(<RecordingPlayer {...recording} seek={{ seconds: 2.875 }} compact />);
  expect(audio.currentTime).toBe(2.875);
  expect(audio.paused).toBe(false);
});

it('does not autoplay another recording from a previously handled SIP click', async () => {
  const seek = { seconds: 4 };
  const view = render(<RecordingPlayer {...recording} seek={seek} />, { wrapper: I18nProvider });
  const first = media();
  load(first);
  await screen.findByRole('slider');
  expect(first.paused).toBe(false);
  view.rerender(<RecordingPlayer label="4000" url="/call-audio/two.wav" seek={seek} />);
  const second = media();
  load(second);
  await screen.findByRole('slider');
  expect(second.paused).toBe(true);
  expect(second.currentTime).toBe(0);
});

it('lets the user pause while the replacement channel is still loading', async () => {
  render(<RecordingPlayer {...recording} />, { wrapper: I18nProvider });
  const audio = media();
  await screen.findByRole('slider');
  load(audio);
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  audio.currentTime = 4;
  fireEvent.click(screen.getByRole('button', { name: 'RX' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  load(audio);
  expect(audio.currentTime).toBe(4);
  expect(audio.paused).toBe(true);
});

it('follows the replay clock, pauses before recording start, and forwards waveform seeks', async () => {
  const onSeek = vi.fn();
  const replay = { seconds: -1, playing: true, speed: 10, onSeek };
  const view = render(<RecordingPlayer {...recording} replay={replay} />, { wrapper: I18nProvider });
  const audio = media();
  load(audio);
  await screen.findByRole('slider');
  expect(audio.paused).toBe(true);
  view.rerender(<RecordingPlayer {...recording} replay={{ ...replay, seconds: 3.5 }} />);
  expect(audio.currentTime).toBe(3.5);
  expect(audio.playbackRate).toBe(10);
  expect(audio.paused).toBe(false);
  view.rerender(<RecordingPlayer {...recording} replay={{ ...replay, seconds: 4, playing: false }} />);
  expect(audio.currentTime).toBe(4);
  expect(audio.paused).toBe(true);
  seekSlider(screen.getByRole('slider'), 0.56);
  expect(onSeek).toHaveBeenCalledWith(7);
  view.rerender(<RecordingPlayer {...recording} replay={{ ...replay, seconds: 20 }} />);
  expect(audio.paused).toBe(true);
  expect(audio.currentTime).toBe(12.5);
  view.rerender(<RecordingPlayer {...recording} />);
  expect(audio.playbackRate).toBe(1);
  expect(screen.getByRole('button', { name: 'Play' })).toBeVisible();
});

it('sends the original URL and selected channel to native save, keeping playback usable after failure', async () => {
  const save = vi.fn().mockRejectedValue(new Error('disk full'));
  render(<RecordingPlayer {...recording} onSave={save} />, { wrapper: I18nProvider });
  const audio = media();
  await screen.findByRole('slider');
  load(audio);
  fireEvent.click(screen.getByRole('button', { name: 'TX' }));
  load(audio);
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Save TX WAV/ }));
  expect(save).toHaveBeenCalledWith('/call-audio/one.wav', 'tx');
  expect(await screen.findByText(/Could not save/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(audio.paused).toBe(false);
});

it('stops the old recording and removes its waveform and export when the next file is missing', async () => {
  const view = render(<RecordingPlayer {...recording} />, { wrapper: I18nProvider });
  expect(screen.getByRole('status')).toHaveTextContent(/Loading/);
  const audio = media();
  await screen.findByRole('slider');
  load(audio);
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  view.rerender(<RecordingPlayer label="5000" url="/call-audio/deleted.wav" />);
  expect(await screen.findByText('Recording unavailable')).toBeVisible();
  expect(audio.paused).toBe(true);
  expect(screen.queryByRole('slider')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});
