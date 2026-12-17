import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { useExecutionStore } from '../store/execution-store';
import type { ActionLog, SIPMessageDetail } from '../types/execution';
import { ExecutionLog } from './execution-log';
import { ExecutionTimeline, SipTimeline } from './execution-timeline';

const audio = { callId: 'a', codec: 'PCMA', clockRate: 8000, txPayload: 8, rxPayload: 8, cseq: 42 };
function entry(sequence: number, sipMessage?: Partial<SIPMessageDetail>): ActionLog {
  return {
    timestamp: 1000 + sequence, sequence, id: String(sequence), instanceId: 'phone', instanceLabel: '4000', nodeId: '',
    source: sipMessage ? 'sip' : 'action', message: '', level: 'info',
    ...(sipMessage ? { sipMessage: { method: 'INVITE', direction: 'sent', callId: 'a', cseq: 42, branch: 'tx',
      from: '4000', to: '5000', routeKind: 'pbx', pbxId: 'lab', ...sipMessage } } : { negotiatedAudio: audio }),
  };
}
const offer = entry(1, { audioCodecs: 'PCMU,PCMA' });
const answer = entry(2, { direction: 'received', messageType: 'response', responseCode: 200, reasonPhrase: 'OK', audioCodecs: 'PCMU,PCMA' });
const selected = entry(3);
const current = () => screen.getByRole('region', { name: 'Connected audio codec' });
beforeEach(() => useExecutionStore.getState().actions.reset());

it('displays the engine-selected second codec in SIP logs and the live ladder without creating a SIP packet', () => {
  const { actions } = useExecutionStore.getState();
  actions.syncEngineRunningState(true, 'live');
  render(<><ExecutionTimeline /><ExecutionLog /></>, { wrapper: I18nProvider });
  act(() => { actions.addActionLog(offer); actions.addActionLog(answer); });
  expect(screen.queryByRole('region', { name: 'Connected audio codec' })).toBeNull();
  expect(screen.getByTestId('timeline-detail')).toHaveTextContent('PCMU, PCMA');
  act(() => actions.addActionLog(selected));
  expect(current()).toHaveTextContent(/4000.*PCMA\/8000.*PT 8/);
  expect(current()).not.toHaveTextContent('PCMU');
  const logs = screen.getByRole('list', { name: 'Execution logs' });
  expect(logs).toHaveTextContent(/Connected audio codec.*PCMA\/8000/);
  expect(useExecutionStore.getState().callMessages).toHaveLength(2);
  fireEvent.click(screen.getByLabelText('200 OK (INVITE) raw SIP message'));
  const panel = screen.getByRole('region', { name: 'Raw SIP Message' });
  expect(panel).toHaveTextContent(/Offer.*PCMU, PCMA.*Answer.*PCMU, PCMA/);
  expect(panel).toHaveTextContent('PCMA/8000');
});

it('updates the active codec on re-INVITE, preserves earlier evidence and separates PBX endpoints', () => {
  const update = entry(4, { inDialog: true, cseq: 43, branch: 'next', audioCodecs: 'PCMU' });
  const ok = entry(5, { direction: 'received', messageType: 'response', responseCode: 200, reasonPhrase: 'OK', cseq: 43, branch: 'next', audioCodecs: 'PCMU' });
  const next = { ...entry(6), negotiatedAudio: { ...audio, codec: 'PCMU', cseq: 43, txPayload: 0, rxPayload: 96 } };
  const other = { ...entry(7), instanceId: 'other', negotiatedAudio: { ...audio, codec: 'G729' } };
  render(<SipTimeline callMessages={[offer, answer, update, ok]} actionLogs={[selected, next, other]} />, { wrapper: I18nProvider });
  expect(current()).toHaveTextContent(/PCMU\/8000.*TX PT 0.*RX PT 96/);
  expect(current()).not.toHaveTextContent(/G729|PCMA/);
  fireEvent.click(screen.getByLabelText('200 OK (INVITE) raw SIP message'));
  expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('PCMA/8000');
  fireEvent.click(screen.getByLabelText('200 OK (re-INVITE) raw SIP message'));
  expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('PCMU/8000');
});

it('identifies an offerless INVITE followed by a 200 offer and ACK answer', () => {
  const ack = entry(3, { method: 'ACK', branch: 'ack', audioCodecs: 'PCMA' });
  render(<SipTimeline callMessages={[entry(1, {}), answer, ack]} actionLogs={[entry(4)]} />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByLabelText('ACK raw SIP message'));
  expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent(/Offer PCMU, PCMA.*Answer PCMA.*PCMA\/8000/);
});

it('isolates provisional SDP by To-tag and preserves each 183 when the 200 has no SDP', () => {
  const provisional = (sequence: number, toTag: string, audioCodecs: string) => entry(sequence, {
    direction: 'received', messageType: 'response', responseCode: 183, toTag, audioCodecs,
  });
  const final = entry(5, { direction: 'received', messageType: 'response', responseCode: 200, toTag: 'b' });
  const calls = [offer, provisional(2, 'a', 'PCMU'), provisional(3, 'b', 'PCMA'), provisional(4, 'a', 'G722'), final];
  render(<SipTimeline callMessages={calls} />, { wrapper: I18nProvider });
  const early = screen.getAllByLabelText('183 (INVITE) raw SIP message');
  for (const [index, name] of ['PCMU', 'PCMA', 'G722'].entries()) {
    fireEvent.click(early[index]);
    expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent(`Provisional SDP ${name}`);
  }
  fireEvent.click(screen.getByLabelText('200 (INVITE) raw SIP message'));
  expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('Provisional SDP PCMA');
  expect(screen.queryByRole('region', { name: 'Connected audio codec' })).toBeNull();
});

it('keeps selections on the confirmed PBX leg when the response forks', () => {
  const other = entry(2, { direction: 'received', messageType: 'response', responseCode: 200, toTag: 'other', audioCodecs: 'PCMU' });
  const confirmed = entry(3, { direction: 'received', messageType: 'response', responseCode: 200, toTag: 'chosen', audioCodecs: 'PCMA' });
  const choice = { ...entry(4), negotiatedAudio: { ...audio, branch: 'tx', toTag: 'chosen' } };
  render(<SipTimeline callMessages={[offer, other, confirmed]} actionLogs={[choice]} />, { wrapper: I18nProvider });
  const replies = screen.getAllByLabelText('200 (INVITE) raw SIP message');
  fireEvent.click(replies[0]);
  expect(screen.getByRole('region', { name: 'Raw SIP Message' })).not.toHaveTextContent('PCMA/8000');
  fireEvent.click(replies[1]);
  expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('PCMA/8000');
});

it('never calls a provisional, rejected, or different transaction connected and clears it on REGISTER selection', () => {
  const view = (code: number) => <SipTimeline callMessages={[offer, entry(2, { direction: 'received', messageType: 'response', responseCode: code, audioCodecs: 'PCMA' })]}
    registerMessages={[entry(8, { callId: 'reg', method: 'REGISTER' })]} actionLogs={[selected]} />;
  const { rerender } = render(view(183), { wrapper: I18nProvider });
  expect(screen.queryByRole('region', { name: 'Connected audio codec' })).toBeNull();
  rerender(view(488));
  expect(screen.queryByRole('region', { name: 'Connected audio codec' })).toBeNull();
  rerender(<SipTimeline callMessages={[offer, answer]} actionLogs={[{ ...selected, negotiatedAudio: { ...audio, cseq: 12 } }]} />);
  expect(screen.queryByRole('region', { name: 'Connected audio codec' })).toBeNull();
  rerender(view(200));
  expect(current()).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /4000 Register/ }));
  expect(screen.queryByRole('region', { name: 'Connected audio codec' })).toBeNull();
  expect(within(screen.getByTestId('timeline-detail')).getByText('REGISTER')).toBeVisible();
});
