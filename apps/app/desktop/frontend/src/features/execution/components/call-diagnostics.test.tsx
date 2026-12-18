import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { Event as StoredEvent } from '../../../../bindings/teleflow/internal/app/runlog/models';
import { useExecutionStore } from '../store/execution-store';
import { nextTraffic, trafficKey } from '../lib/rtp-traffic';
import type { ActionLog, SIPMessageDetail } from '../types/execution';
import { SipTimeline } from './execution-timeline';
import { storedTrace } from '@/features/logs/components/stored-sip';
import { partitionPbxFlows } from './execution-timeline-model';
import { analyzeSignals } from '../lib/signal-diagnostics';
import { diagnosticReport, legEvidence } from '../lib/call-evidence';

function packet(sequence: number, sip: Partial<SIPMessageDetail> = {}): ActionLog {
  return { id: String(sequence), sequence, timestamp: 1000 + sequence * 100, instanceId: 'a', instanceLabel: '4000', nodeId: '', message: '', level: 'info', source: 'sip', sipMessage: {
    routeKind: 'pbx', pbxId: 'lab', callId: 'wire', method: 'INVITE', cseq: 1, branch: 'initial', fromTag: 'a', from: '4000', to: '5000',
    direction: 'sent', messageType: sip.responseCode ? 'response' : 'request', ...sip,
  } };
}
const req = { sourceAddr: '10.0.0.1:5070', destinationAddr: '192.0.2.8:5060', transport: 'UDP', viaAddr: '10.0.0.1:5060', viaRport: 'requested', contactAddr: '203.0.113.9:5061', sdpAudioAddr: '10.0.0.1:30000' };
const calls = [packet(1, req), packet(2, req), packet(3, { direction: 'received', responseCode: 200, toTag: 'b', viaReceived: '203.0.113.9', viaRport: '5062' }),
  packet(4, { method: 'ACK', toTag: 'b', branch: 'confirmed' }), packet(5, { direction: 'received', method: 'BYE', cseq: 2, branch: 'bye', fromTag: 'b', toTag: 'a', reasonProtocol: 'Q.850', reasonCause: 16, reasonText: 'Normal call clearing' })];
afterEach(() => useExecutionStore.getState().actions.reset());

it('shows socket and advertised addresses independently and opens the first BYE without moving ladder rows', () => {
  render(<SipTimeline callMessages={calls} />, { wrapper: I18nProvider });
  const arrows = () => [...screen.getByTestId('timeline-detail').querySelectorAll('g[role=button]')];
  const original = arrows();
  expect(original).toHaveLength(5);
  expect(original[0].querySelector('title')).toHaveTextContent(/10.0.0.1:5070.*192.0.2.8:5060.*Contact.*203.0.113.9:5061.*Via.*10.0.0.1:5060/);
  expect(original[2].querySelector('title')).toHaveTextContent(/received.*203.0.113.9.*rport.*5062/);
  expect(original[1]).toHaveTextContent('Retransmission');
  expect(screen.queryByRole('region', { name: 'Call diagnostics' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Call diagnostics' }));
  const panel = screen.getByRole('region', { name: 'Call diagnostics' });
  expect(panel).toHaveTextContent(/Q.850.*16.*Normal call clearing/);
  expect(panel).toHaveTextContent('200 ms');
  expect(panel).toHaveTextContent('PBX → 4000');
  fireEvent.click(within(panel).getByRole('button', { name: /PBX → 4000/ }));
  expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('BYE');
  expect(arrows()).toEqual(original);
  expect(arrows()[4]).toHaveAttribute('aria-pressed','true');
});

it('keeps final RTP observations separate from packets and exports no raw messages, audio or recording links', () => {
  const saved = storedTrace([{
    instanceId: 'a', sipMessage: undefined, sequence: 10, timestamp: 1800, source: 'engine', level: 'info', kind: 'rtp-diagnostics',
    message: 'RTP', nodeId: '', rtpDiagnostics: { sipCallId: 'wire', received: 63, sent: 65, media: { rxPT: 0, rxAddr: '192.0.2.8:5000' } },
  }]);
  const row = packet(1, { ...req, raw: 'Authorization: private-value' });
  const group = partitionPbxFlows([], [row], []).flows[0];
  const signals = analyzeSignals(group);
  const leg = legEvidence(signals.legs[0], group, signals, [], saved.savedMedia, {});
  leg.track.recordingUrl = '/call-audio/private.wav';
  const report = diagnosticReport(group, signals, [leg]);
  expect(JSON.parse(report).endpoints[0].rtp).toMatchObject({ sent: 65, received: 63, media: { rxPT: 0, rxAddr: '192.0.2.8:5000' } });
  expect(report).not.toMatch(/private-value|private.wav|Authorization/);
  expect(saved.sipMessages).toEqual([]);
});

it('retains sequence, G.711 and report values in archived diagnostics and redacted event timings', () => {
  const media = {
    rxDetails: { gaps: 2, missing: 1, wraps: 1, late: 1, duplicates: 3, ptChanges: 1, intervals: 5,
      intervalMs: 19.875, meanIntervalMs: 20, maxIntervalMs: 41, ptimeMs: 20, silenceMs: 40, voiceMs: 60,
      rr: { count: 1, at: 1420, ssrc: 100, blocks: 1, source: 99, lost: 2, lossPercent: 12.5, jitter: 42, lastSeq: 65537 } },
    markers: [{ kind: 'pt', at: 1410, side: 'rx', from: 8, to: 0 }, { kind: 'dtmfEnd', at: 1430, side: 'rx', durationMs: 125 }],
  };
  const saved = storedTrace([StoredEvent.createFrom(JSON.stringify({
    instanceId: 'a', sequence: 12, timestamp: 1700, source: 'engine', level: 'info', kind: 'rtp-diagnostics',
    message: 'RTP', nodeId: '', rtpDiagnostics: { sipCallId: 'wire', received: 12, sent: 12, media },
  }))]);
  render(<SipTimeline callMessages={calls} savedMedia={saved.savedMedia} />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Call diagnostics' }));
  const panel = screen.getByRole('region', { name: 'Call diagnostics' });
  fireEvent.click(within(panel).getByRole('button', { name: /RTP packet details/ }));
  expect(panel).toHaveTextContent(/Sequence gaps.*2.*Missing.*1.*Wraps.*1/i);
  expect(panel).toHaveTextContent(/19.875 ms.*ptime.*20 ms/);
  expect(panel).toHaveTextContent(/silence.*40 ms.*non-silent.*60 ms/i);
  expect(panel).toHaveTextContent(/RTCP RR.*12.5%.*42/);
  expect(panel).toHaveTextContent(/PT 8 → 0.*DTMF end.*125 ms/);
});

it('keeps valid saved events readable when a malformed interval or report cannot be displayed', () => {
  const saved = storedTrace([StoredEvent.createFrom({
    instanceId: 'a', sequence: 12, timestamp: 1700, kind: 'rtp-diagnostics',
    rtpDiagnostics: { sipCallId: 'wire', received: 10, sent: 2, media: {
      rxDetails: { intervals: 1, intervalMs: 'malformed', rr: { blocks: 1 } },
      markers: [null, { kind: 'dtmfEnd', at: 1430, side: 'rx', durationMs: 125 }],
    } },
  })]);
  render(<SipTimeline callMessages={calls} savedMedia={saved.savedMedia} />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Call diagnostics' }));
  const panel = screen.getByRole('region', { name: 'Call diagnostics' });
  fireEvent.click(within(panel).getByRole('button', { name: /RTP packet details/ }));
  expect(panel).toHaveTextContent(/DTMF end.*125 ms/);
  expect(panel).not.toHaveTextContent(/malformed|NaN|RTCP RR/);
});

it('plays only the selected leg after hangup and never borrows audio from another run', async () => {
  const record = (instanceId: string) => nextTraffic(undefined, {
    instanceId, sipCallId: 'wire', received: 10, sent: 10, timestamp: 2000, rxEnabled: true, rxActive: false,
    final: true, recording: 'ready', recordingUrl: `/call-audio/${instanceId}.wav`, recordingStartedAt: 1200,
  });
  useExecutionStore.setState({ logRunId: 'current', rtpTraffic: {
    [trafficKey('a', 'wire')]: record('a'), [trafficKey('b', 'wire')]: record('b'),
  } });
  const other = { ...packet(2, { direction: 'received' }), instanceId: 'b', instanceLabel: '5000' };
  const messages = [calls[0], other];
  const view = render(<SipTimeline callMessages={messages} logRunId="current" />, { wrapper: I18nProvider });
  const shelf = screen.getByRole('region', { name: 'Call recordings' });
  expect(within(shelf).getByLabelText('4000 Play call recording')).toHaveAttribute('src', '/call-audio/a.wav');
  await chooseOption(within(shelf).getByRole('combobox', { name: 'Call recordings' }), /^5000 ·/);
  expect(within(shelf).getByLabelText('5000 Play call recording')).toHaveAttribute('src', '/call-audio/b.wav');
  expect(within(shelf).queryByLabelText('4000 Play call recording')).toBeNull();
  view.rerender(<SipTimeline callMessages={messages} logRunId="previous" />);
  expect(shelf).not.toBeInTheDocument();
});

it('compares DTMF counts only across the two observed endpoints of this call', () => {
  const other = { ...packet(2, { direction: 'received' }), instanceId: 'b', instanceLabel: '5000' };
  const saved = storedTrace(['a', 'b', 'unrelated'].map((instanceId, index) => ({
    sequence: 10 + index, instanceId, timestamp: 2000, level: 'info', kind: 'rtp-diagnostics', nodeId: '', source: 'engine', message: 'RTP',
    rtpDiagnostics: { sipCallId: 'wire', sent: 10, received: 10, media: { dtmfTx: 3, dtmfRx: index, monitored: true } },
  })));
  render(<SipTimeline callMessages={[calls[0], other]} savedMedia={saved.savedMedia} />, { wrapper: I18nProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Call diagnostics' }));
  const panel = screen.getByRole('region', { name: 'Call diagnostics' });
  fireEvent.click(within(panel).getByRole('button', { name: /^DTMF/ }));
  expect(panel).toHaveTextContent('4000 TX 3 → 5000 RX 1');
  const addresses = within(panel).getByRole('button', { name: 'SIP addresses' });
  expect(addresses).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(addresses);
  expect(addresses).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(within(panel).getByRole('button', { name: '5000' }));
  expect(panel).toHaveTextContent('5000 TX 3 → 4000 RX 0');
  fireEvent.keyDown(panel, { key: 'Escape' });
  expect(panel).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Call diagnostics' })).toHaveFocus();
});

it('scopes media to the wire call and distinguishes digital silence, address mismatch, loss and hold', () => {
  const key = trafficKey('a', 'wire');
  const sample = { instanceId: 'a', sipCallId: 'wire', received: 110, sent: 120, timestamp: 3300, rxEnabled: true, rxActive: true, final: false,
    media: { rxAddr: '192.0.2.7:32000', txAddr: '192.0.2.8:31000', localAddr: '10.0.0.1:30000', sdpRemote: '192.0.2.8:31000', silentMs: 2200, rxSSRC: 500, rxPT: 0, dtmfTx: 3, dtmfRx: 1, rxChanges: 1, txEnabled: true, monitored: true } };
  useExecutionStore.setState({ status: 'running', rtpTraffic: { [key]: nextTraffic(undefined, sample) }, rtpByCall: { ':wire': [
    { at: 3000, startedAt: 1500, instanceId: 'a', received: 99, lost: 1, lossPercent: 1, jitterMs: 3, mos: 4, final: false },
  ] } });
  render(<SipTimeline callMessages={calls.slice(0,4)} running />, { wrapper: I18nProvider });
  expect(screen.getByRole('region', { name: 'RTP packets' })).toHaveTextContent('Digital silence');
  expect(screen.getByTestId('timeline-detail').querySelector('g title')).toHaveTextContent(/Last RTP.*10.0.0.1:30000 → 192.0.2.8:31000.*192.0.2.7:32000 → 10.0.0.1:30000/);
  fireEvent.click(screen.getByRole('button', { name: 'Call diagnostics' }));
  const panel = screen.getByRole('region', { name: 'Call diagnostics' });
  expect(panel).toHaveTextContent('192.0.2.7:32000');
  expect(panel).toHaveTextContent('192.0.2.8:31000');
  expect(panel).toHaveTextContent('PT 0');
  expect(panel).toHaveTextContent('SSRC 500');
  expect(panel).toHaveTextContent('1.00%');
  expect(panel).toHaveTextContent('TX 3 · RX 1');
  act(() => useExecutionStore.setState({ rtpTraffic: { [key]: nextTraffic(undefined, { ...sample, rxEnabled: false }) } }));
  expect(screen.getByRole('region', { name: 'RTP packets' })).not.toHaveTextContent('Digital silence');
});
