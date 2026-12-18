import { describe, expect, it } from 'vitest';
import { partitionPbxFlows } from '../components/execution-timeline-model';
import type { ActionLog, SIPMessageDetail } from '../types/execution';
import { analyzeSignals } from './signal-diagnostics';

type Observation = [number, string, SIPMessageDetail['direction'], Partial<SIPMessageDetail>?];

function capture(...observations: Observation[]) {
  const messages = observations.map(([ms, phone, direction, sip], sequence): ActionLog => ({
    id: String(sequence), sequence, timestamp: 1000 + Math.floor(ms), nodeId: '', instanceId: `phone-${phone}`,
    instanceLabel: phone, callId: 'scenario', source: 'sip', level: 'info', message: '',
    sipMessage: {
      timestampMicros: 1_000_000 + Math.round(ms * 1000), routeKind: 'pbx', pbxId: 'lab', direction,
      method: 'INVITE', callId: 'wire', cseq: 1, branch: 'initial', fromTag: 'caller',
      messageType: sip?.responseCode ? 'response' : 'request', ...sip,
    },
  }));
  return partitionPbxFlows([], messages, []).flows[0];
}

const ok = { responseCode: 200, toTag: 'callee' };
const ack = { method: 'ACK', branch: 'ack', toTag: 'callee' };
const bye = { method: 'BYE', cseq: 8, branch: 'bye', fromTag: 'callee', toTag: 'caller' };

describe('analyzeSignals', () => {
  it('times each side of a shared Call-ID using its own first INVITE, answer and BYE', () => {
    const group = capture(
      [0.121, '100', 'sent'], [1, '200', 'received'],
      [0.235, '100', 'received', { responseCode: 100 }],
      [8, '200', 'sent', { responseCode: 180 }], [10, '100', 'received', { responseCode: 180 }],
      [15, '100', 'received', { responseCode: 183 }],
      [23, '200', 'sent', ok], [26, '100', 'received', ok],
      [26.9, '100', 'sent', ack], [33, '200', 'received', ack],
      [220, '200', 'sent', bye], [240, '100', 'received', bye],
      [244, '100', 'sent', { ...bye, responseCode: 200 }], [250, '200', 'received', { ...bye, responseCode: 200 }],
    );
    const { legs, byePaths, retransmissions } = analyzeSignals(group);
    expect(legs).toMatchObject([
      { callId: 'wire', instanceId: 'phone-100', label: '100', tryingMs: 0.114, ringingMs: 9.879,
        progressMs: 14.879, answerMs: 25.879, ackMs: 26.779, durationMs: 214, byeOkMs: 4 },
      { callId: 'wire', instanceId: 'phone-200', label: '200', ringingMs: 7, answerMs: 22, ackMs: 32,
        durationMs: 197, byeOkMs: 30 },
    ]);
    expect(legs[1].tryingMs).toBeUndefined();
    expect(legs[1].progressMs).toBeUndefined();
    expect(byePaths).toEqual([[group.rows[10], group.rows[11]]]);
    expect(retransmissions.size).toBe(0);
  });

  it('follows only linked PBX legs in first-BYE order and keeps the observed Q.850 cause', () => {
    const caller = { callId: 'a', correlationToken: 'dialog' };
    const callee = { callId: 'b', correlationToken: 'dialog' };
    const reason = { reasonProtocol: 'Q.850', reasonCause: 16, reasonText: 'Normal call clearing' };
    const group = capture(
      [1, '100', 'sent', caller], [2, '200', 'received', callee], [3, '100', 'sent'],
      [10, '200', 'sent', { ...callee, ...bye, ...reason }], [11, '100', 'received', bye],
      [12, '200', 'sent', { ...callee, ...bye, ...reason }], [13, '100', 'received', { ...caller, ...bye }],
    );
    const { legs, byePaths } = analyzeSignals(group);
    expect(byePaths).toEqual([[group.rows[3], group.rows[6]], [group.rows[4]]]);
    expect(legs[1].bye).toBe(group.rows[3]);
    expect(legs[1].reason).toEqual({ protocol: 'Q.850', cause: 16, text: 'Normal call clearing', row: group.rows[3] });
    expect(legs[0].reason).toBeUndefined();
    expect(legs[1].durationMs).toBeUndefined();
  });

  it.each([401, 407])('measures through a %i challenge without treating its ACK as acceptance', (responseCode) => {
    const retry = { cseq: 2, branch: 'authenticated' };
    const group = capture(
      [0, '100', 'sent'], [5, '100', 'received', { responseCode, toTag: 'challenge' }],
      [7, '100', 'sent', { method: 'ACK', toTag: 'challenge' }], [10, '100', 'sent', retry],
      [11, '100', 'received', ok], [12, '100', 'received', { ...retry, ...ok, branch: 'other' }],
      [14, '100', 'sent', { ...retry, ...ok }], [15, '100', 'received', { ...retry, ...ok, responseCode: 202 }],
      [16, '100', 'sent', ack], [17, '100', 'sent', { ...ack, cseq: 2, toTag: 'fork' }],
      [18, '100', 'sent', { ...ack, cseq: 2 }],
    );
    const { legs, retransmissions } = analyzeSignals(group);
    expect(legs[0]).toMatchObject({ answerMs: 15, ackMs: 18 });
    expect(legs[0].invite).toBe(group.rows[0]);
    expect(retransmissions.size).toBe(0);
  });

  it('keeps the first release observation while matching the authenticated BYE transaction', () => {
    const retry = { ...bye, cseq: 9, branch: 'authenticated' };
    const group = capture(
      [0, '100', 'sent'], [3, '100', 'received', ok], [4, '100', 'sent', ack],
      [50, '100', 'received', bye], [52, '100', 'sent', { ...bye, responseCode: 407 }],
      [54, '100', 'received', retry], [55, '100', 'sent', { ...bye, responseCode: 200 }],
      [57, '100', 'sent', { ...retry, responseCode: 200 }],
    );
    const { legs, byePaths, retransmissions } = analyzeSignals(group);
    expect(legs[0]).toMatchObject({ durationMs: 47, byeOkMs: 7 });
    expect(byePaths).toEqual([[group.rows[3]]]);
    expect(retransmissions.size).toBe(0);
  });

  it('prefers an explicit Q.850 cause on a failed setup without treating its ACK as a connection', () => {
    const group = capture(
      [0, '100', 'sent'], [10, '100', 'sent', { method: 'CANCEL', reasonProtocol: 'SIP', reasonCause: 487 }],
      [20, '100', 'received', { responseCode: 487, reasonProtocol: 'q.850', reasonCause: 31, reasonText: 'token=private' }],
      [22, '100', 'sent', { method: 'ACK' }],
    );
    const { legs: [leg] } = analyzeSignals(group);
    expect(leg.reason).toEqual({ protocol: 'Q.850', cause: 31, text: 'token=[redacted]', row: group.rows[2] });
    expect(leg.ackMs).toBeUndefined();
  });

  it('links repeats to the original row without combining transactions, observations or forks', () => {
    const group = capture(
      [1, '100', 'sent'], [2, '100', 'received'], [3, '100', 'sent', { cseq: 2 }],
      [4, '100', 'sent', { branch: 'fallback' }], [5, '100', 'sent', { inDialog: true }],
      [6, '100', 'sent'], [7, '100', 'sent'], [8, '100', 'received', ok],
      [9, '100', 'received', { ...ok, toTag: 'fork' }], [10, '100', 'received', ok],
      [11, '100', 'sent', { branch: undefined }], [12, '100', 'sent', { branch: undefined }],
      [13, '100', 'sent', { cseq: undefined }], [14, '100', 'sent', { cseq: undefined }],
    );
    const original = group.rows.slice();
    const { legs, retransmissions } = analyzeSignals(group);
    expect([...retransmissions]).toEqual([
      [original[5].id, original[0]], [original[6].id, original[0]], [original[9].id, original[7]],
    ]);
    expect(legs[0].retransmissions).toBe(3);
    expect(group.rows).toEqual(original);
  });

  it('does not time a re-INVITE, a cancellation response or an unrelated BYE reply as call setup or release', () => {
    const update = { inDialog: true, cseq: 2, branch: 'update', toTag: 'callee' };
    const group = capture(
      [1, '100', 'sent'], [2, '100', 'received', { method: 'CANCEL', ...ok }],
      [3, '100', 'sent', update], [4, '100', 'received', { ...update, ...ok }],
      [5, '100', 'sent', { ...ack, cseq: 2 }], [6, '100', 'received', bye],
      [7, '100', 'received', { ...bye, responseCode: 200 }], [8, '100', 'sent', { ...bye, cseq: 9, responseCode: 200 }],
      [9, '100', 'sent', { ...bye, branch: 'other', responseCode: 200 }],
    );
    const { legs: [leg] } = analyzeSignals(group);
    expect(leg.answerMs).toBeUndefined();
    expect(leg.ackMs).toBeUndefined();
    expect(leg.byeOkMs).toBeUndefined();
    expect(leg.durationMs).toBeUndefined();
  });
});
