import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { logApi, type LogEvent } from '@/features/logs/api';
import { storedTrace } from '@/features/logs/components/stored-sip';
import { useExecutionStore } from '../store/execution-store';
import { nextTraffic, trafficKey } from '../lib/rtp-traffic';
import type { ActionLog, SIPMessageDetail } from '../types/execution';
import { ExecutionTimeline, SipTimeline } from './execution-timeline';

const token = '12345678-90ab-4def-8123-456789abcdef';
const replaces = { replacesCallId: 'consult', replacesFromTag: 'agent', replacesToTag: 'target' };
const local = 'aaaaaaaa111122223333444455556666';
const remote = 'bbbbbbbb111122223333444455556666';
function wire(sequence: number, instanceId: string, callId: string, method: string, details: Partial<SIPMessageDetail> & Record<string, unknown> = {}): ActionLog {
  return { id: `${sequence}`, sequence, instanceId, timestamp: 1000 + sequence, nodeId: '', message: '', level: 'info', source: 'sip',
    sipMessage: { direction: 'sent', messageType: details.responseCode ? 'response' : 'request', method, callId, cseq: 1,
      routeKind: 'pbx', pbxId: 'lab', from: '400', to: '500', ...details } };
}
const first = wire(1, '400', 'original', 'INVITE', { correlationToken: 'pbx-link' });
const second = wire(2, '500', 'agent-call', 'INVITE', { direction: 'received', correlationToken: 'pbx-link' });
const consult = wire(3, '500', 'consult', 'INVITE', { from: '500', to: '600', fromTag: 'agent', toTag: 'target', responseCode: 200, direction: 'received' });
const refer = wire(4, '500', 'agent-call', 'REFER', { from: '500', to: '400', referTarget: '600', transferToken: token, ...replaces });
const replacement = wire(6, '600', 'destination', 'INVITE', { to: '600', direction: 'received', correlationToken: token, referredBy: '500', ...replaces });
const unrelated = wire(5, '601', 'parallel', 'INVITE', { to: '600' });
const ladder = () => [...screen.getByTestId('timeline-detail').querySelectorAll('g[role=button]')];
const routes = () => ladder().map(row => row.querySelector('desc')?.textContent);
const panel = () => screen.getByRole('region', { name: 'Transfer trace' });
function open() {
  fireEvent.click(screen.getByRole('button', { name: 'Transfer trace' }));
  return within(panel());
}

afterEach(() => {
  useExecutionStore.getState().actions.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps every PBX observation in time order and traces the REFER through the tagged consult and replacement', () => {
  const accepted = wire(7, '500', 'agent-call', 'REFER', { responseCode: 202, direction: 'received' });
  const notify = wire(8, '500', 'agent-call', 'NOTIFY', { referStatus: 486, referEventId: 1 });
  const calls = [notify, first, second, consult, refer, unrelated, replacement, accepted];
  render(<SipTimeline callMessages={calls} initialSelection="original" />, { wrapper: I18nProvider });
  expect(routes()).toEqual(['400 → PBX', 'PBX → 500', '500 → PBX', 'PBX → 500', '500 → PBX']);
  const view = open();
  expect(routes()).toEqual(['400 → PBX', 'PBX → 500', 'PBX → 500', '500 → PBX', 'PBX → 600', 'PBX → 500', '500 → PBX']);
  expect(panel()).toHaveTextContent('Replaces');
  expect(panel()).toHaveTextContent('Referred-By');
  expect(panel()).toHaveTextContent('NOTIFY');
  expect(panel()).toHaveTextContent('486');
  expect(panel()).not.toHaveTextContent(token);
  expect(view.queryByRole('button', { name: /SIP · 601/ })).toBeNull();
  fireEvent.click(view.getByRole('button', { name: 'SIP · 600 · destination' }));
  expect(ladder()[4]).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Transfer trace' }));
  expect(routes()).toEqual(['400 → PBX', 'PBX → 500', '500 → PBX', 'PBX → 500', '500 → PBX']);
});

it('shows forwarding numbers and a partial session as suggestions, never as extra calls, even in the phone timeline', () => {
  const calls = [wire(1, '400', 'earlier', 'INVITE', { sessionId: local }),
    wire(2, '600', 'forwarded', 'INVITE', { direction: 'received', to: '600', sessionId: local, diversion: ['500'],
      historyInfo: ['500', '600'], assertedIdentity: ['400'], referredBy: '500' })];
  useExecutionStore.setState({ callMessages: calls });
  render(<ExecutionTimeline initialSelection="forwarded" />, { wrapper: I18nProvider });
  const view = open();
  for (const field of ['Diversion', 'History-Info', 'P-Asserted-Identity', 'Session-ID', 'Referred-By', 'Suggested', 'earlier']) {
    expect(panel()).toHaveTextContent(field);
  }
  expect(view.queryByRole('button', { name: 'SIP · 400 · earlier' })).toBeNull();
  expect(routes()).toEqual(['PBX → 600']);
});

it('does not promote an absent dialog, mismatched tags or a non-unique transfer marker', () => {
  const missing = wire(1, '500', 'agent-call', 'REFER', { ...replaces, replacesCallId: 'not-observed' });
  const conflicting = wire(2, '500', 'agent-call', 'REFER', { ...replaces, replacesToTag: 'wrong' });
  const firstRefer = wire(4, '500', 'agent-call', 'REFER', { transferToken: token, referTarget: '600' });
  const duplicate = wire(7, '700', 'duplicate', 'INVITE', { direction: 'received', to: '600', correlationToken: token });
  render(<SipTimeline callMessages={[missing, conflicting, consult, firstRefer, replacement, duplicate]} query="agent-call" />, { wrapper: I18nProvider });
  open();
  expect(panel()).toHaveTextContent('not-observed');
  expect(panel()).toHaveTextContent('Not captured');
  const warning = within(panel()).getByText('Ambiguous').parentElement!;
  expect(warning).toHaveTextContent('destination');
  expect(warning).toHaveTextContent('duplicate');
  expect(routes()).toEqual(['500 → PBX', '500 → PBX', '500 → PBX']);
});

it('starts at the transfer in a busy PBX view, then exposes legacy identity clues without joining those calls', async () => {
  const legacy = wire(5, '700', 'old-forward', 'INVITE', { from: 'anonymous', to: '700', direction: 'received',
    routingHeaders: { 'P-ASSERTED-IDENTITY': { values: ['400'] } }, raw: 'Authorization: private' });
  const background = wire(0, '800', 'background', 'INVITE', { from: '800' });
  render(<SipTimeline callMessages={[background, first, refer, legacy, replacement]} />, { wrapper: I18nProvider });
  const view = open();
  expect(view.getByRole('button', { name: 'SIP · 500 · agent-call' })).toBeVisible();
  await chooseOption(view.getByRole('combobox', { name: 'Trace from Call-ID' }), /· old-forward$/);
  expect(panel()).toHaveTextContent('Suggested · P-Asserted-Identity');
  expect(panel()).not.toHaveTextContent('private');
  expect(routes()).toEqual(['PBX → 700']);
});

it('keeps competing destination numbers outside a blind transfer and identifies the competing Call-IDs', () => {
  const blind = wire(1, '500', 'blind', 'REFER', { referTarget: '600', from: '500' });
  const one = wire(2, '600', 'first-attempt', 'INVITE', { to: '600', referredBy: '500' });
  const two = wire(3, '600', 'second-attempt', 'INVITE', { to: '600', referredBy: '500' });
  render(<SipTimeline callMessages={[blind, one, two]} initialSelection="blind" />, { wrapper: I18nProvider });
  const view = open();
  const warning = view.getByText('Ambiguous').parentElement!;
  expect(warning).toHaveTextContent('first-attempt');
  expect(warning).toHaveTextContent('second-attempt');
  expect(routes()).toEqual(['500 → PBX']);
});

it('keeps a receiver with conflicting initial INVITE markers separate in the normal ladder and the trace', () => {
  const conflict = wire(4, '500', 'agent-call', 'INVITE', { direction: 'received', correlationToken: 'other' });
  const other = wire(0, '401', 'colliding-source', 'INVITE', { correlationToken: 'other' });
  render(<SipTimeline callMessages={[first, second, other, conflict]} query="agent-call" />, { wrapper: I18nProvider });
  expect(routes()).toEqual(['PBX → 500', 'PBX → 500']);
  open();
  expect(routes()).toEqual(['PBX → 500', 'PBX → 500']);
});

it('links a reversed full Session-ID only in the same PBX, not a coincident local UUID or a REGISTER', () => {
  const caller = wire(1, '400', 'a', 'INVITE', { sessionId: local, sessionRemoteId: remote });
  const receiver = wire(2, '500', 'b', 'INVITE', { sessionId: remote, sessionRemoteId: local, direction: 'received', responseCode: 200 });
  const other = wire(3, '600', 'foreign', 'INVITE', { sessionId: remote, sessionRemoteId: local, pbxId: 'other' });
  const register = wire(4, '500', 'registration', 'REGISTER', { sessionId: local, sessionRemoteId: remote });
  render(<SipTimeline callMessages={[caller, receiver, other, register]} initialSelection="a" />, { wrapper: I18nProvider });
  open();
  expect(panel()).toHaveTextContent('Explicit');
  expect(routes()).toEqual(['400 → PBX', 'PBX → 500']);
});

it('switches direct call observations without inventing a PBX or promoting a mismatched Replaces', () => {
  const calls = [consult, refer, replacement].map(log => ({ ...log, sipMessage: { ...log.sipMessage!, routeKind: 'direct' as const } }));
  render(<SipTimeline callMessages={calls} initialSelection="agent-call" />, { wrapper: I18nProvider });
  const view = open();
  fireEvent.click(view.getByRole('button', { name: 'SIP · 600 · destination' }));
  expect(ladder()).toHaveLength(1);
  expect(ladder()[0]).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('timeline-detail')).not.toHaveTextContent('PBX');
});

it('keeps a later archived page as the anchor and revises a transfer match if another saved destination appears', async () => {
  const transfer = wire(9, '500', 'original', 'REFER', { transferToken: token, referTarget: '600' });
  const a = wire(10, '600', 'target-a', 'INVITE', { correlationToken: token, direction: 'received' });
  const b = wire(11, '600', 'target-b', 'INVITE', { correlationToken: token, direction: 'received' });
  const saved = (logs: ActionLog[]) => logs.map(log => ({ ...log, kind: 'sip' })) as LogEvent[];
  vi.spyOn(logApi, 'queryEvents').mockImplementation(async (_, { after }) => after === 10
    ? { events: saved([b]) } : { events: saved([transfer, a]), next: 10 });
  render(<SipTimeline callMessages={[transfer]} query="original" loadRawMessage={async () => undefined} logRunId="paged" savedMedia={{}} />, { wrapper: I18nProvider });
  const view = open();
  const more = await view.findByRole('button', { name: 'Load more saved signals' });
  expect(routes()).toEqual(['500 → PBX', 'PBX → 600']);
  fireEvent.click(more);
  expect(await view.findByText('Ambiguous')).toBeVisible();
  expect(routes()).toEqual(['500 → PBX']);
});

it('finds a leg outside an archived Call-ID filter without loading raw packets and uses its saved codec, RTP and exact agent recording', async () => {
  const destination = wire(7, '600', 'destination', 'INVITE', { to: '600', toTag: 'd', responseCode: 200, audioCodecs: 'PCMA', sdpAudioAddr: '192.0.2.10:8910' });
  const archiveEvents = [second, consult, refer, replacement, destination].map(log => ({ ...log, kind: 'sip' })) as LogEvent[];
  const sample = { instanceId: '600', sipCallId: 'destination', timestamp: 1010, sent: 1, received: 2, rxEnabled: true, rxActive: false, final: true };
  const key = trafficKey('600', 'destination');
  useExecutionStore.setState({ rtpTraffic: { [key]: nextTraffic(undefined, { ...sample, media: { txAddr: 'live.invalid:9999' } }) } });
  archiveEvents.push({ ...archiveEvents[4], sequence: 8, timestamp: 1008, kind: 'audio-codec', sipMessage: undefined,
    negotiatedAudio: { callId: 'destination', codec: 'PCMA', cseq: 1, toTag: 'd', clockRate: 8000, txPayload: 8, rxPayload: 8 } },
  { ...archiveEvents[4], sequence: 9, timestamp: 1009, kind: 'rtp-diagnostics', sipMessage: undefined,
    rtpDiagnostics: { ...sample, media: { txAddr: '192.0.2.20:4400', rxAddr: '192.0.2.30:4400' } } });
  const stored = storedTrace(archiveEvents.filter(event => event.sipMessage?.callId === 'agent-call'));
  vi.spyOn(logApi, 'queryEvents').mockResolvedValue({ events: archiveEvents });
  vi.spyOn(logApi, 'getCallRTP').mockResolvedValue([{
      instanceId: '600', startedAt: 1008, at: 1010, received: 2, lost: 0, jitterMs: 21.57, final: true,
      lossPercent: null,
      mos: null
  }]);
  vi.stubGlobal('fetch', async () => Response.json({ rx: [0, 1], tx: [0, 1], duration: 10 }));
  const raw = vi.fn(async () => undefined);
  function Saved() {
    const [recordingId, onSelect] = useState('');
    return <SipTimeline {...stored} callMessages={[]} query="agent-call" loadRawMessage={raw} logRunId="archive" archive={{ recordingId, onSelect, recordings: [
      { id: 'foreign', instanceId: '800', sipCallId: 'destination', startedAt: 1000, url: '/foreign.wav' },
      { id: 'matched', instanceId: '600', sipCallId: 'destination', startedAt: 1000, url: '/matched.wav' },
    ] }} />;
  }
  render(<Saved />, { wrapper: I18nProvider });
  const view = open();
  const recording = await view.findByRole('button', { name: 'Recording · 600 · destination' });
  for (const text of ['PCMA/8000', '192.0.2.10:8910', '192.0.2.20:4400', '192.0.2.30:4400']) expect(panel()).toHaveTextContent(text);
  expect(panel()).not.toHaveTextContent('live.invalid');
  expect(raw).not.toHaveBeenCalled();
  fireEvent.click(recording);
  expect(screen.getByLabelText('600 Play call recording')).toHaveAttribute('src', '/matched.wav');
  expect(screen.queryByLabelText('800 Play call recording')).toBeNull();
  fireEvent.click(view.getByRole('button', { name: 'RTP · destination' }));
  expect(await screen.findByText('21.57')).toBeVisible();
});
