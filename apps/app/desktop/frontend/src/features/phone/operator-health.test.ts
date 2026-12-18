import { expect, it } from 'vitest';
import { callSummary, checkContinuity, mediaIssue } from './operator-health';
import { nextTraffic } from '../execution/lib/rtp-traffic';
import type { ActionLog, SIPMessageDetail } from '../execution/types/execution';

function packet(timestamp: number, overrides: Partial<SIPMessageDetail> = {}): ActionLog {
  return {
    id: String(timestamp),
    instanceId: '4000',
    nodeId: '',
    timestamp,
    message: '',
    source: 'sip',
    level: 'info',
    sipMessage: { callId: 'wire', method: 'INVITE', direction: 'sent', cseq: 1, ...overrides },
  };
}
it('measures outgoing calls once, excluding inbound answers and re-INVITEs', () => {
  const calls = [
    packet(100),
    packet(110),
    packet(150, { direction: 'received', responseCode: 401 }),
    packet(180, { cseq: 2 }),
    packet(350, { direction: 'received', responseCode: 200, cseq: 2 }),
    packet(351, { direction: 'received', responseCode: 200, cseq: 2 }),
    packet(500, { callId: 'inc', direction: 'received' }),
    packet(550, { callId: 'inc', responseCode: 200 }),
    packet(800, { callId: 'new', inDialog: true }),
    packet(900, { callId: 'busy' }),
  ];
  expect(callSummary(calls)).toMatchObject({ attempts: 2, answered: 1, mean: 250 });
});
it('does not equate a new call on the same DN with call survival or a hold with RTP loss', () => {
  const track = nextTraffic(undefined, {
    instanceId: '4000',
    sipCallId: 'wire',
    sent: 125,
    received: 0,
    rxActive: true,
    rxEnabled: true,
    timestamp: 2500,
    final: true,
  });
  expect(mediaIssue(track)).toBe(true);
  expect(mediaIssue({ ...track, media: { rxEnabled: false } })).toBe(false);
  expect(checkContinuity('wire', 'other', 12, 14)).toBe('lost');
  expect(checkContinuity('wire', 'wire', 12, 12)).toBe('waiting');
  expect(checkContinuity('wire', 'wire', 12, 14)).toBe('media');
});
