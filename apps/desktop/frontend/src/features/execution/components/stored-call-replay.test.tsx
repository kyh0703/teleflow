import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { logApi } from '@/features/logs/api';
import type { ActionLog } from '../types/execution';
import { SipTimeline } from './execution-timeline';
import { seekSlider } from './seek-slider.test-utils';

const calls: ActionLog[] = [
  { id: 'invite', timestamp: 1000, nodeId: '', instanceId: 'a', instanceLabel: '100', source: 'sip', level: 'info', message: '',
    sipMessage: { direction: 'sent', method: 'INVITE', callId: 'saved', from: '100', to: '200' } },
  { id: 'ack', timestamp: 2000, nodeId: '', instanceId: 'b', instanceLabel: '200', source: 'sip', level: 'info', message: '',
    sipMessage: { direction: 'received', method: 'ACK', callId: 'saved', from: '100', to: '200' } },
  { id: 'bye', timestamp: 4000, nodeId: '', instanceId: 'a', instanceLabel: '100', source: 'sip', level: 'info', message: '',
    sipMessage: { direction: 'sent', method: 'BYE', callId: 'saved', from: '100', to: '200' } },
];

beforeEach(() => {
  vi.spyOn(logApi, 'getCallRTP').mockResolvedValue([]);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('replays actual rows in time order while preserving PBX lanes, then restores the whole flow', async () => {
  render(<SipTimeline callMessages={calls} logRunId="stored" />, { wrapper: I18nProvider });
  expect(screen.getByLabelText('BYE raw SIP message')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Replay call' }));
  const controls = screen.getByRole('region', { name: 'Call replay' });
  fireEvent.click(within(controls).getByRole('button', { name: 'Pause replay' }));
  expect(screen.queryByLabelText('ACK raw SIP message')).toBeNull();
  expect(screen.getByText('PBX')).toBeVisible();
  seekSlider(within(controls).getByRole('slider'), 1 / 3);
  expect(screen.getByLabelText('ACK raw SIP message')).toBeVisible();
  expect(screen.queryByLabelText('BYE raw SIP message')).toBeNull();
  await chooseOption(within(controls).getByRole('combobox'), '10×');
  vi.useFakeTimers();
  fireEvent.click(within(controls).getByRole('button', { name: 'Start replay' }));
  act(() => { vi.advanceTimersByTime(200); });
  expect(screen.getByLabelText('BYE raw SIP message')).toBeVisible();
  fireEvent.click(within(controls).getByRole('button', { name: 'Stop replay' }));
  expect(screen.queryByLabelText('BYE raw SIP message')).toBeNull();
  fireEvent.click(within(controls).getByRole('button', { name: 'Close replay' }));
  expect(screen.getByLabelText('BYE raw SIP message')).toBeVisible();
});

it('reveals stored RTP samples only at their capture time and seeks to the first fault', async () => {
  vi.mocked(logApi.getCallRTP).mockResolvedValue([
    { at: 2500, startedAt: 2000, instanceId: 'b', received: 97, lost: 3, lossPercent: 3, jitterMs: 12, mos: 3.8, final: false },
  ]);
  render(<SipTimeline callMessages={calls} logRunId="stored" />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Replay call' }));
  const controls = screen.getByRole('region', { name: 'Call replay' });
  fireEvent.click(within(controls).getByRole('button', { name: 'Pause replay' }));
  expect(await screen.findByText('No RTP samples at this position')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Jump to first fault' }));
  const quality = screen.getByRole('region', { name: 'Replay RTP samples' });
  expect(quality).toHaveTextContent('3%');
  expect(quality).toHaveTextContent('12 ms');
  expect(within(controls).getByRole('slider')).toHaveAttribute('aria-valuenow', '1500');
  expect(screen.queryByLabelText('BYE raw SIP message')).toBeNull();
});

it('synchronizes recording selection and keeps replay long enough to hear the selected recording', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ rx: [0, 1], tx: [1, 0], duration: 10 }));
  function StoredCall() {
    const [recordingId, onSelect] = useState('one');
    return <SipTimeline callMessages={calls} logRunId="stored" archive={{ recordingId, onSelect, recordings: [
      { id: 'one', sipCallId: 'saved', instanceId: 'a', instanceLabel: '100', startedAt: 500, url: '/one.wav' },
      { id: 'two', sipCallId: 'saved', instanceId: 'b', instanceLabel: '200', startedAt: 2000, url: '/two.wav' },
    ] }} />;
  }
  render(<StoredCall />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Replay call' }));
  const controls = screen.getByRole('region', { name: 'Call replay' });
  fireEvent.click(within(controls).getByRole('button', { name: 'Pause replay' }));
  const slider = within(controls).getByRole('slider');
  expect(slider.getAttribute('aria-valuetext')).toMatch(/:00\.500$/);
  await chooseOption(screen.getByRole('combobox', { name: 'Call recordings' }), /^200 ·/);
  expect(slider).toHaveAttribute('aria-valuenow', '1500');
  const audio = screen.getByLabelText<HTMLAudioElement>('200 Play call recording');
  Object.defineProperties(audio, { duration: { value: 10 }, readyState: { value: HTMLMediaElement.HAVE_METADATA } });
  fireEvent.loadedMetadata(audio);
  expect(slider).toHaveAttribute('aria-valuemax', '11500');
  const recordingSlider = await screen.findByRole('slider', { name: 'Seek recording' });
  seekSlider(recordingSlider, 0.7);
  expect(slider).toHaveAttribute('aria-valuenow', '8500');
  expect(audio.currentTime).toBe(7);
});

it('never presents missing stored RTP as sampled traffic and recovers from a load failure', async () => {
  vi.mocked(logApi.getCallRTP).mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
  render(<SipTimeline callMessages={calls} logRunId="stored" />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Replay call' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pause replay' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load stored RTP samples');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No RTP samples at this position')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Jump to first fault' })).toBeDisabled();
});

it('reuses cached stored RTP samples when reopening the same call replay', async () => {
  vi.mocked(logApi.getCallRTP).mockResolvedValue([
    { at: 2500, startedAt: 2000, instanceId: 'b', received: 97, lost: 3, lossPercent: 3, jitterMs: 12, mos: 3.8, final: false },
  ]);
  const first = render(<SipTimeline callMessages={calls} logRunId="cached-run" />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Replay call' }));
  fireEvent.click(within(screen.getByRole('region', { name: 'Call replay' })).getByRole('button', { name: 'Pause replay' }));
  await screen.findByText('No RTP samples at this position');
  first.unmount();
  render(<SipTimeline callMessages={calls} logRunId="cached-run" />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Replay call' }));
  fireEvent.click(within(screen.getByRole('region', { name: 'Call replay' })).getByRole('button', { name: 'Pause replay' }));
  fireEvent.click(screen.getByRole('button', { name: 'Jump to first fault' }));
  expect(screen.getByRole('region', { name: 'Replay RTP samples' })).toHaveTextContent('3%');
  expect(logApi.getCallRTP).toHaveBeenCalledTimes(1);
});

it('jumps to the captured evidence for an ACK fault without requiring an RTP sample', async () => {
  const invite = { ...calls[0], sipMessage: { ...calls[0].sipMessage!, cseq: 1, branch: 'initial' } };
  const reply = { ...invite, id: 'ok-1', timestamp: 2000,
    sipMessage: { ...invite.sipMessage, direction: 'received' as const, messageType: 'response' as const, responseCode: 200, reasonPhrase: 'OK' } };
  render(<SipTimeline callMessages={[invite, reply, { ...reply, id: 'ok-2', timestamp: 3000 }]} logRunId="stored" />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Replay call' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pause replay' }));
  const jump = screen.getByRole('button', { name: 'Jump to first fault' });
  expect(jump).toBeEnabled();
  fireEvent.click(jump);
  expect(screen.getByRole('slider', { name: 'Replay position' })).toHaveAttribute('aria-valuenow', '1000');
  expect(screen.getAllByLabelText('200 OK raw SIP message')).toHaveLength(1);
});

it('keeps registration diagnostics reachable without requiring a call or RTP', () => {
  const registrations = calls.slice(0, 1).map(log => ({ ...log, sipMessage: { ...log.sipMessage!, method: 'REGISTER' } }));
  render(<SipTimeline callMessages={[]} registerMessages={registrations} />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Call diagnostics' }));
  expect(screen.getByRole('button', { name: 'Close diagnostics' })).toBeVisible();
});
