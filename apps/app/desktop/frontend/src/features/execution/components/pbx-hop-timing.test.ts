import { describe, expect, it } from 'vitest';
import type { ActionLog, SIPMessageDetail } from '../types/execution';
import { partitionPbxFlows } from './execution-timeline-model';
import { findPbxHopSources } from './pbx-hop-timing';

type Hop = [string, SIPMessageDetail['direction'], Partial<SIPMessageDetail>?];

function matches(...hops: Hop[]) {
  const messages = hops.map(([instanceId, direction, sip], sequence): ActionLog => ({
    id: String(sequence), timestamp: 1000, sequence, instanceId, nodeId: '', message: '', level: 'info', source: 'sip',
    sipMessage: {
      routeKind: 'pbx', pbxId: 'lab', direction, method: 'INVITE', callId: 'call', cseq: 7,
      branch: `via-${instanceId}`, messageType: sip?.responseCode ? 'response' : 'request', ...sip,
    },
  }));
  const { flows } = partitionPbxFlows([], messages, []);
  return [...findPbxHopSources(flows[0])];
}

const ringing = { responseCode: 180 };
const ok = { responseCode: 200 };
const ack = { method: 'ACK' };
const bye = { method: 'BYE', cseq: 23 };
const caller = { callId: 'leg-a', cseq: 11 };
const callee = { callId: 'leg-b', cseq: 90 };
const inviteA: Hop = ['4000', 'sent', { ...caller, correlationToken: 'link' }];
const inviteB: Hop = ['5000', 'received', { ...callee, correlationToken: 'link' }];

describe('PBX observation intervals', () => {
  it('links each observation to the correct source, skipping hop-local Trying', () => {
    expect(matches(
      ['4000', 'sent'], ['4000', 'received', { responseCode: 100 }], ['5000', 'received'],
      ['5000', 'sent', ringing], ['4000', 'received', ringing],
      ['5000', 'sent', ok], ['4000', 'received', ok],
      ['4000', 'sent', ack], ['5000', 'received', ack],
      ['5000', 'sent', bye], ['4000', 'received', bye],
      ['4000', 'sent', { ...bye, ...ok }], ['5000', 'received', { ...bye, ...ok }],
    )).toEqual([[2, 0], [4, 3], [6, 5], [8, 7], [10, 9], [12, 11]]);
  });

  it('uses each linked dialog leg’s own CSeq for responses and ACK', () => {
    expect(matches(
      inviteA, inviteB,
      ['5000', 'sent', { ...callee, ...ringing }], ['4000', 'received', { ...caller, ...ringing }],
      ['5000', 'sent', { ...callee, ...ok }], ['4000', 'received', { ...caller, ...ok }],
      ['4000', 'sent', { ...caller, ...ack }], ['5000', 'received', { ...callee, ...ack }],
      ['5000', 'sent', { ...callee, ...bye }], ['4000', 'received', { ...caller, ...bye, cseq: 35 }],
      ['4000', 'sent', { ...caller, ...bye, cseq: 35, ...ok }], ['5000', 'received', { ...callee, ...bye, ...ok }],
    )).toEqual([[1, 0], [3, 2], [5, 4], [7, 6], [9, 8], [11, 10]]);
  });

  it('does not use a linked dialog to join unrelated transactions', () => {
    expect(matches(
      inviteA, inviteB,
      ['5000', 'sent', { ...callee, ...ringing }], ['4000', 'received', { ...caller, ...ringing, cseq: 12 }],
      ['5000', 'sent', { ...callee, ...ok }], ['4000', 'received', { ...caller, ...ok, branch: 'another' }],
      ['4000', 'sent', { ...caller, ...ack }], ['5000', 'received', { ...callee, ...ack, cseq: 91 }],
    )).toEqual([[1, 0]]);
  });

  it('does not guess which of two outstanding INVITEs the PBX forwarded', () => {
    const retry: Hop = ['4000', 'sent', { ...caller, cseq: 12, correlationToken: 'link' }];
    const challenge: Hop = ['4000', 'received', { ...caller, responseCode: 407 }];
    expect(matches(inviteA, retry, inviteB)).toEqual([]);
    expect(matches(inviteA, challenge, inviteB)).toEqual([]);
    expect(matches(inviteA, challenge, retry, inviteB)).toEqual([[3, 2]]);
  });

  it('keeps each retransmission separate instead of reusing or guessing a matching hop', () => {
    expect(matches(
      ['4000', 'sent'], ['5000', 'received'], ['4000', 'sent'], ['5000', 'received'],
      ['5000', 'sent', ok], ['4000', 'received', ok], ['5000', 'sent', ok], ['4000', 'received', ok],
    )).toEqual([[1, 0], [5, 4]]);
    expect(matches(['4000', 'sent'], ['4000', 'sent'], ['5000', 'received'])).toEqual([]);
  });

  it('does not infer a route from overlapping call times or a fork', () => {
    expect(matches(inviteA, ['5000', 'received', { callId: 'different' }])).toEqual([]);
    expect(matches(['4000', 'sent'], ['5000', 'received'], ['6000', 'received'])).toEqual([]);
    expect(matches(inviteA, inviteB, ['5000', 'received', { callId: 'leg-c', correlationToken: 'link' }])).toEqual([]);
  });

  it('tracks interleaved observations by transaction rather than row adjacency', () => {
    expect(matches(
      ['4000', 'sent'], ['5000', 'received', { callId: 'other' }], ['5000', 'received'],
      ['5000', 'sent', ringing], ['5000', 'sent', ok], ['4000', 'received', ringing], ['4000', 'received', ok],
    )).toEqual([[2, 0], [5, 3], [6, 4]]);
  });

  it.each([100, 401, 407])('keeps hop-local %i responses separate', (responseCode) => {
    expect(matches(['5000', 'sent', { responseCode }], ['4000', 'received', { responseCode }])).toEqual([]);
  });

  it('keeps unmatched, reversed, and same-phone observations separate', () => {
    expect(matches(['5000', 'received'], ['4000', 'sent'])).toEqual([]);
    expect(matches(['4000', 'sent'], ['4000', 'received'], ['5000', 'sent', ok])).toEqual([]);
    expect(matches(['4000', 'sent', { callId: '' }], ['5000', 'received', { callId: '' }])).toEqual([]);
    expect(matches(['4000', 'sent', { cseq: undefined }], ['5000', 'received', { cseq: undefined }])).toEqual([]);
    expect(matches(['4000', 'sent'], ['5000', 'received', { cseq: 8 }])).toEqual([]);
    expect(matches(['4000', 'sent'], ['5000', 'received', { inDialog: true }])).toEqual([]);
    expect(matches(['4000', 'sent'], ['5000', 'received', ack])).toEqual([]);
    expect(matches(['5000', 'sent', ringing], ['4000', 'received', ok])).toEqual([]);
  });
});
