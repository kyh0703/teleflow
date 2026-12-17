import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { useExecutionStore } from '../store/execution-store';
import { ExecutionTimeline, SipTimeline } from './execution-timeline';

const invite = { direction: 'sent' as const, callId: 'one', method: 'INVITE', from: '100', to: '200' };
const sent = { id: '1', instanceId: 'a', instanceLabel: 'Alice', nodeId: 'dial', timestamp: 100, sipMessage: invite,
  level: 'info' as const, source: 'sip' as const, message: 'INVITE' };
const received = { ...sent, id: '2', instanceId: 'b', instanceLabel: 'Bob', sipMessage: { ...invite, direction: 'received' as const } };
const first = { instanceId: 'a', startedAt: 200, at: 450, received: 10, lost: 2, lossPercent: 16.67, jitterMs: 2.75, mos: null, final: false };
const last = { ...first, at: 800, received: 29, lost: 1, lossPercent: 3.33, jitterMs: 0, mos: 4.09, final: true };

afterEach(() => useExecutionStore.getState().actions.reset());

it('opens the affected receiver rather than the first RTP series for a shared Call-ID', () => {
  useExecutionStore.setState({ status: 'running', rtpByCall: { ':one': [first, { ...last, instanceId: 'b', jitterMs: 123.45 }] } });
  render(<SipTimeline callMessages={[sent, received]} initialQuality initialReceiver="b" running />, { wrapper: I18nProvider });
  const view = within(screen.getByRole('region', { name: 'RTP quality' }));
  expect(view.getByText('123.45')).toBeVisible();
  expect(view.queryByText('2.75')).toBeNull();
});

it('keeps receive sides and calls independent and inspects snapshots without adding cumulative totals', async () => {
  useExecutionStore.setState({ status: 'running', callMessages: [sent, received, { ...sent, id: '3', timestamp: 20, sipMessage: { ...invite, callId: 'other' } }],
    rtpByCall: { ':one': [first, { ...last, instanceId: 'b', jitterMs: 123.45, mos: 2.31 }], ':other': [{ ...last, jitterMs: 50.42 }] } });
  render(<ExecutionTimeline />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'RTP quality' }));
  const view = within(screen.getByRole('region', { name: 'RTP quality' }));
  expect(view.getByText('2.75')).toBeVisible();
  expect(view.queryByText('123.45')).toBeNull();
  expect(view.getByText('—')).toBeVisible();
  act(() => useExecutionStore.setState((state) => { state.rtpByCall[':one'].push(last); }));
  expect(view.getByText('0.00')).toBeVisible();
  expect(view.getByText('29')).toBeVisible();
  fireEvent.keyDown(view.getByRole('slider'), { key: 'Home' });
  expect(view.getByText('16.67')).toBeVisible();
  await chooseOption(view.getByRole('combobox'), 'Bob');
  expect(view.getByText('123.45')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /other/ }));
  expect(screen.getByText('50.42')).toBeVisible();
  expect(screen.queryByText('123.45')).toBeNull();
});

it('jumps to the worst readings, skips unavailable MOS, and returns to the latest point', () => {
  useExecutionStore.setState({ callMessages: [sent], rtpByCall: { ':one': [
    first, { ...last, at: 600, received: 18, jitterMs: 15, mos: 4.1, final: false },
    { ...last, at: 730, received: 21, jitterMs: 10, mos: 2.2, final: false }, last,
  ] } });
  render(<ExecutionTimeline />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'RTP quality' }));
  const slider = screen.getByRole('slider');
  fireEvent.click(screen.getByRole('button', { name: 'Peak jitter' }));
  expect(slider).toHaveAttribute('aria-valuenow', '1');
  expect(screen.getByText('15.00')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Lowest estimated MOS' }));
  expect(slider).toHaveAttribute('aria-valuenow', '2');
  expect(screen.getByText('2.20')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Peak packet loss' }));
  expect(slider).toHaveAttribute('aria-valuenow', '0');
  fireEvent.click(screen.getByRole('button', { name: 'Latest' }));
  expect(slider).toHaveAttribute('aria-valuenow', '3');
});

it('distinguishes an unmeasured call from an observed window with no packets', () => {
  useExecutionStore.setState({ callMessages: [sent] });
  render(<ExecutionTimeline />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'RTP quality' }));
  expect(screen.getByText(/PlayAudio/)).toBeVisible();
  expect(screen.queryByRole('img', { name: 'RTP MOS' })).toBeNull();
  act(() => useExecutionStore.setState({ rtpByCall: { ':one': [{ ...last, received: 0, lost: 0, jitterMs: null, lossPercent: null, mos: null }] } }));
  expect(screen.getByText(/No RTP packets/)).toBeVisible();
  expect(screen.queryByText('0.00')).toBeNull();
});
