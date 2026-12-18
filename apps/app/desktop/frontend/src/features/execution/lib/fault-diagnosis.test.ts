import { describe, expect, it } from 'vitest';
import type { ActionLog, SIPMessageDetail } from '../types/execution';
import type { TimelineGroup, TimelineRow } from '../components/execution-timeline-model';
import { analyzeSignals } from './signal-diagnostics';
import { legEvidence, type MediaIndex } from './call-evidence';
import { trafficKey, type TrafficSample } from './rtp-traffic';
import { analyzeFaults } from './fault-diagnosis';

type Observation = [number, Partial<SIPMessageDetail>, string?];
function capture(observations: Observation[], kind: TimelineGroup['kind'] = 'call'): TimelineGroup {
  const rows = observations.map(([at, sip, instance = 'phone'], i): TimelineRow => {
    const detail: SIPMessageDetail = { method: 'INVITE', direction: 'sent', callId: 'call', cseq: 1, branch: 'initial', fromTag: 'a', ...sip };
    const log: ActionLog = { id: String(i), timestamp: 1000 + Math.floor(at), instanceId: instance, instanceLabel: instance, nodeId: '', message: '', source: 'sip', level: 'info', sipMessage: detail };
    return { id: String(i), timestamp: log.timestamp, timestampMicros: (1000 + at) * 1000, label: detail.method!, meta: '', log };
  }).sort((a, b) => a.timestampMicros! - b.timestampMicros!);
  return { id: 'group', kind, title: '', metaLabel: '', status: '', latestTimestamp: rows.at(-1)?.timestamp ?? 0, messageCount: rows.length, lanes: [], rows, messages: rows.map(row => row.log) };
}
const answer: Partial<SIPMessageDetail> = { responseCode: 200, direction: 'received', toTag: 'b' };
const bye: Partial<SIPMessageDetail> = { method: 'BYE', direction: 'received', cseq: 2, branch: 'bye', fromTag: 'b', toTag: 'a' };
function diagnose(group: TimelineGroup, traffic: MediaIndex = {}) {
  const signals = analyzeSignals(group);
  return analyzeFaults(group, signals.legs.map(leg => legEvidence(leg, group, signals, [], traffic, {})));
}
function media(overrides: Partial<TrafficSample> = {}): MediaIndex {
  return { [trafficKey('phone', 'call')]: { instanceId: 'phone', sipCallId: 'call', timestamp: 6000, sent: 150, received: 0, rxEnabled: true, rxActive: true, final: false,
    media: { firstTxAt: 2000, monitored: true, txEnabled: true, rxEnabled: true }, ...overrides } };
}

describe('automatic SIP fault diagnosis', () => {
  it('links repeated accepted INVITEs without ACK to their own endpoint and dialog', () => {
    const group = capture([[0, {}], [100, answer], [600, answer], [200, { method: 'ACK', branch: 'ack', toTag: 'other' }]]);
    const finding = diagnose(group).find(item => item.kind === 'missing-ack');
    expect(finding?.rows.map(row => row.id)).toEqual(['1', '2']);
    expect(finding?.evidence.en).toMatch(/0\.5 s/);
    expect(finding?.possibleCauses.en).toMatch(/NAT/);
    expect(finding?.possibleCauses.ko).toBeTruthy();
  });

  it.each([
    [[0, {}], [100, answer], [101, answer]],
    [[0, {}], [100, answer], [600, answer], [700, { method: 'ACK', branch: 'ack', toTag: 'b' }]],
    [[0, {}], [100, answer], [600, { ...answer, toTag: 'other' }]],
    [[0, {}], [100, answer], [600, { ...answer, cseq: 2 }]],
    [[0, {}], [100, answer], [600, answer, 'other-phone']],
  ].map(observations => ({ observations: observations as Observation[] })))('does not mistake capture duplicates, ACKed dialogs or different transactions for missing ACK (%#)', ({ observations }) => {
    expect(diagnose(capture(observations)).filter(item => item.kind === 'missing-ack')).toEqual([]);
  });

  it('uses elapsed monitored media time, not packet count alone, for TX without RX', () => {
    const group = capture([[0, {}], [500, answer]]);
    const finding = diagnose(group, media()).find(item => item.kind === 'one-way-media');
    expect(finding?.rows.map(row => row.id)).toEqual(['1']);
    expect(finding?.evidence.en).toMatch(/TX 150.*RX 0.*4 s/);
    expect(finding?.possibleCauses.en).toMatch(/firewall/);
  });

  it.each([
    { timestamp: 2500 }, { received: 1 }, { rxEnabled: false }, { rxActive: false },
    { media: { firstTxAt: 2000, monitored: false } },
    { media: { firstTxAt: 2000, monitored: true, txEnabled: false } },
  ])('does not label early, unmonitored or intentionally paused media as one-way (%j)', override => {
    expect(diagnose(capture([[0, {}], [500, answer]]), media(override)).filter(item => item.kind === 'one-way-media')).toEqual([]);
  });

  it('retains final monitored observations without treating declared send-only audio as loss', () => {
    const group = capture([[0, {}], [500, answer]]);
    expect(diagnose(group, media({ final: true, rxActive: false })).some(item => item.kind === 'one-way-media')).toBe(true);
    const sendOnly = capture([[0, {}], [500, { ...answer, audioDirection: 'recvonly' }]]);
    expect(diagnose(sendOnly, media()).some(item => item.kind === 'one-way-media')).toBe(false);
  });

  it('measures approximately 32-second termination from acceptance, not the original INVITE', () => {
    const group = capture([[0, {}], [5000, answer], [37000, bye]]);
    const finding = diagnose(group).find(item => item.kind === 'termination-32s');
    expect(finding?.rows.map(row => row.id)).toEqual(['1', '2']);
    expect(finding?.evidence.en).toMatch(/32 s/);
    expect(diagnose(capture([[0, {}], [5000, answer], [32000, bye]])).some(item => item.kind === 'termination-32s')).toBe(false);
  });

  it('describes 488 as SDP rejection with codec incompatibility only a possible cause', () => {
    const finding = diagnose(capture([[0, {}], [50, { responseCode: 488, direction: 'received' }]])).find(item => item.kind === 'sdp-rejected');
    expect(finding?.rows.map(row => row.id)).toEqual(['0', '1']);
    expect(finding?.title.en).toMatch(/488/);
    expect(finding?.possibleCauses.en).toMatch(/codec.*security/i);
  });

  it('correlates termination with negotiated session expiry without exposing raw authentication', () => {
    const group = capture([[0, {}], [100, { ...answer, raw: 'SIP/2.0 200 OK\r\nSession-Expires: 90;refresher=uac\r\nAuthorization: secret\r\n\r\n' }], [90100, bye]]);
    const finding = diagnose(group).find(item => item.kind === 'session-timer');
    expect(finding?.rows.map(row => row.id)).toEqual(['1', '2']);
    expect(finding?.evidence.en).toMatch(/90 s/);
    expect(JSON.stringify([finding?.title, finding?.evidence, finding?.possibleCauses])).not.toMatch(/Authorization/);
  });

  it('resets session expiry after a successful UPDATE and ignores an unrelated dialog refresh', () => {
    const timer = { ...answer, raw: 'SIP/2.0 200 OK\r\nSession-Expires: 90;refresher=uas\r\n\r\n' };
    const refreshed = capture([[0, {}], [100, timer], [45000, { method: 'UPDATE', cseq: 2, toTag: 'b', branch: 'refresh' }],
      [45100, { ...timer, method: 'UPDATE', cseq: 2, branch: 'refresh' }], [90100, bye]]);
    expect(diagnose(refreshed).some(item => item.kind === 'session-timer')).toBe(false);
    const unrelated = capture([[0, {}], [100, timer], [45100, { ...timer, method: 'UPDATE', cseq: 2, toTag: 'other' }], [90100, bye]]);
    expect(diagnose(unrelated).some(item => item.kind === 'session-timer')).toBe(true);
  });

  it('recognizes repeated similar long call endings as a periodic pattern, not proven session-timer expiry', () => {
    const observations: Observation[] = [];
    for (let i = 0; i < 3; i++) {
      const callId = `call-${i}`;
      observations.push([i * 100000, { callId }], [i * 100000 + 100, { ...answer, callId }], [i * 100000 + 90100, { ...bye, callId }]);
    }
    const finding = diagnose(capture(observations, 'pbx')).find(item => item.kind === 'periodic-termination');
    expect(finding?.rows).toHaveLength(6);
    expect(finding?.possibleCauses.en).toMatch(/session timer/i);
  });

  it.each([401, 407])('supports REGISTER groups and distinct repeated %i challenges', responseCode => {
    const observations: Observation[] = [[0, { method: 'REGISTER' }], [100, { method: 'REGISTER', direction: 'received', responseCode }],
      [1000, { method: 'REGISTER', cseq: 2, branch: 'retry' }], [1100, { method: 'REGISTER', direction: 'received', cseq: 2, branch: 'retry', responseCode }]];
    const group = capture(observations, 'register');
    const finding = diagnose(group).find(item => item.kind === 'registration-auth');
    expect(finding?.rows.map(row => row.id)).toEqual(['1', '3']);
    expect(finding?.evidence.en).toMatch(/1 s/);
    expect(diagnose(capture([...observations, [2000, { method: 'REGISTER', direction: 'received', responseCode: 200, cseq: 3 }]], 'register'))).toEqual([]);
  });

  it('does not report normal single challenges or retransmissions as authentication loops', () => {
    const group = capture([[0, { method: 'REGISTER' }], [100, { method: 'REGISTER', direction: 'received', responseCode: 401 }],
      [1100, { method: 'REGISTER', direction: 'received', responseCode: 401 }]], 'register');
    expect(diagnose(group)).toEqual([]);
  });
});
