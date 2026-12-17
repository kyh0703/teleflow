import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { RecordingShelf } from './recording-shelf';
import { seekSlider } from './seek-slider.test-utils';
import { logApi } from '@/features/logs/api';
import { trafficKey } from '../lib/rtp-traffic';

const recordings = [
  { id: 'first', sipCallId: 'call', instanceId: 'a', instanceLabel: '100', startedAt: 1000, url: '/first.wav' },
  { id: 'second', sipCallId: 'call', instanceId: 'b', instanceLabel: '200', startedAt: 3000, url: '/second.wav' },
];
beforeEach(() => vi.stubGlobal('fetch', async () => Response.json({ rx: [0, 1], tx: [1, 0], duration: 10 })));
afterEach(() => vi.unstubAllGlobals());

it('translates recording-relative seeks and duration into the absolute replay clock for the selected endpoint', async () => {
  const onSeek = vi.fn();
  const onDuration = vi.fn();
  const onSelect = vi.fn();
  const view = render(<RecordingShelf recordings={recordings} recordingId="second" onSelect={onSelect}
    replay={{ at: 5500, playing: false, speed: 0.5, onSeek, onDuration }} />, { wrapper: I18nProvider });
  const audio = screen.getByLabelText<HTMLAudioElement>('200 Play call recording');
  Object.defineProperties(audio, { duration: { value: 10 }, readyState: { value: HTMLMediaElement.HAVE_METADATA } });
  fireEvent.loadedMetadata(audio);
  expect(audio.currentTime).toBe(2.5);
  expect(audio.playbackRate).toBe(0.5);
  expect(onDuration).toHaveBeenCalledWith(13000);
  seekSlider(await screen.findByRole('slider', { name: 'Seek recording' }), 0.45);
  expect(onSeek).toHaveBeenCalledWith(7500);
  await chooseOption(screen.getByRole('combobox', { name: 'Call recordings' }), /^100 ·/);
  expect(onSelect).toHaveBeenCalledWith('first');
  view.rerender(<RecordingShelf recordings={recordings} recordingId="first" onSelect={onSelect}
    replay={{ at: 5500, playing: false, speed: 0.5, onSeek, onDuration }} />);
  expect(screen.queryByLabelText('200 Play call recording')).toBeNull();
  expect(screen.getByLabelText('100 Play call recording')).toHaveAttribute('src', '/first.wav');
});

it('uses only the selected archived endpoint for marker seeks on the replay clock', async () => {
  const onSeek = vi.fn();
  const sample = { instanceId: 'b', sipCallId: 'call', timestamp: 9500, sent: 0, received: 12, final: true, rxEnabled: true, rxActive: false };
  render(<RecordingShelf recordings={recordings} recordingId="second" onSelect={vi.fn()}
    savedMedia={{ [trafficKey('b', 'call')]: { ...sample, media: { markers: [{ at: 5010, side: 'rx', kind: 'late' }] } },
      [trafficKey('a', 'call')]: { ...sample, instanceId: 'a', media: { markers: [{ at: 5010, side: 'tx', kind: 'duplicate' }] } } }}
    replay={{ at: 4900, playing: false, speed: 1, onSeek }} />, { wrapper: I18nProvider });
  fireEvent.click(await screen.findByRole('button', { name: /RX.*late/i }));
  expect(onSeek).toHaveBeenCalledWith(5010);
  expect(screen.queryByRole('button', { name: /duplicate/i })).toBeNull();
});

it('looks up markers for the archive even without an open SIP trace', async () => {
  const query = vi.spyOn(logApi, 'queryEvents').mockResolvedValue({ events: [{
    kind: 'rtp-diagnostics', timestamp: 8000, level: 'info', source: 'engine', sequence: 2, message: 'RTP', instanceId: 'a', nodeId: '',
    rtpDiagnostics: { sipCallId: 'call', sent: 1, received: 0, media: { markers: [{ at: 3050, kind: 'marker', side: 'tx', seq: 88 }] } },
  }] });
  try {
    render(<RecordingShelf archiveRunId="archive-one" recordings={recordings} recordingId="first" onSelect={vi.fn()} />, { wrapper: I18nProvider });
    fireEvent.click(await screen.findByRole('button', { name: /TX.*marker.*88/i }));
    expect(query).toHaveBeenCalledWith('archive-one', expect.objectContaining({ sipCallId: 'call', instanceIds: ['a'] }));
  } finally {
    query.mockRestore();
  }
});

it('keeps independent playback and recording export available when replay is off', async () => {
  render(<RecordingShelf recordings={recordings} recordingId="first" onSelect={vi.fn()} />, { wrapper: I18nProvider });
  expect(screen.getByRole('button', { name: 'Play' })).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Playback speed' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Save Stereo WAV' })).toHaveAttribute('href', '/first.wav?download=1');
  expect(await screen.findByRole('slider', { name: 'Seek recording' })).toHaveAttribute('aria-valuenow', '0');
});
