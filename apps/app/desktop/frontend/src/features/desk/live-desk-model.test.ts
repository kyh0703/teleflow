import { describe, expect, it } from 'vitest';
import type { PoolLoadSample } from '@/features/execution/components/pool-load-monitor';
import type { SIPMessageDetail } from '@/features/execution/types/execution';
import { nextTraffic, trafficKey } from '@/features/execution/lib/rtp-traffic';
import { DeskRun, recordingTarget } from './live-desk-model';

const group = { id: 'source', startDn: '0099', endDn: '0100' };

function wire(sequence: number, fields: Partial<SIPMessageDetail>, runId = 'current') {
  return {
    runId,
    logRunId: `log-${runId}`,
    sequence,
    timestamp: sequence * 10,
    nodeId: '',
    instanceId: group.id,
    level: 'info' as const,
    source: 'sip' as const,
    message: '',
    sipMessage: {
      method: 'REGISTER',
      from: '0099',
      to: '0099',
      callId: 'reg',
      cseq: 1,
      pool: true,
      direction: fields.responseCode ? ('received' as const) : ('sent' as const),
      messageType: fields.responseCode ? ('response' as const) : ('request' as const),
      ...fields,
    },
  };
}

describe('desk run evidence', () => {
  it('prefers a playable retained leg and targets its archive when SIP messages roll off', () => {
    const desk = new DeskRun('current', []);
    desk.log(wire(1, { method: 'INVITE', callId: 'new' }));
    const clip = (sipCallId: string) =>
      nextTraffic(undefined, {
        instanceId: 'source',
        sipCallId,
        timestamp: 1200,
        final: true,
        sent: 8,
        received: 8,
        rxActive: true,
        rxEnabled: true,
        recording: 'ready',
        recordingUrl: '/audio/' + sipCallId,
        recordingStartedAt: 1000,
      });
    const tracks = { [trafficKey('source', 'old')]: clip('old'), [trafficKey('source', 'new')]: clip('new') };
    expect(recordingTarget(desk.snapshot().calls, tracks, 'archive')).toEqual({ callId: 'new' });
    expect(recordingTarget([], tracks, 'archive')).toMatchObject({ runId: 'archive', callId: 'old' });
    expect(recordingTarget([], tracks, undefined)).toBeUndefined();
  });
  it('counts distinct confirmed DNs, not configured lines, challenges, stale responses or unregisters', () => {
    const desk = new DeskRun('current', [group]);
    desk.log(wire(1, {}));
    desk.log(wire(2, { responseCode: 401 }));
    desk.log(wire(3, { cseq: 2 }));
    desk.log(wire(4, { responseCode: 200 }));
    desk.log(wire(5, { cseq: 2, responseCode: 200 }, 'other'));
    expect(desk.snapshot().confirmed).toBe(0);
    expect(desk.snapshot().issues).toEqual([]);
    desk.log(wire(6, { cseq: 2, responseCode: 200 }));
    desk.log(wire(7, { cseq: 2, responseCode: 200 }));
    desk.log(wire(8, { cseq: 3, registrationContacts: [{ uri: 'sip:0099@local', expires: 0 }] }));
    desk.log(wire(9, { cseq: 3, responseCode: 200 }));
    desk.log(wire(10, { from: '0100', to: '0100', callId: 'u', registrationExpires: 0 }));
    desk.log(wire(11, { from: '0100', to: '0100', callId: 'u', responseCode: 200 }));
    const state = desk.snapshot();
    expect(state.confirmed).toBe(1);
    expect(state.lines).toMatchObject([
      { dn: '0099', confirmed: true, registration: { status: 'removed' } },
      { dn: '0100', confirmed: false, registration: { status: 'removed' } },
    ]);
  });

  it('preserves the last call and registration evidence for a DN after its trace rolls off', () => {
    const desk = new DeskRun('current', [group]);
    desk.log(wire(1, {}));
    desk.log(wire(2, { responseCode: 200 }));
    const invite = { method: 'INVITE', callId: 'dial', to: '500' };
    desk.log(wire(3, invite));
    desk.log(wire(4, { ...invite, responseCode: 486 }));
    desk.log(wire(5, { ...invite, method: 'ACK' }));
    for (let i = 6; i < 606; i++) {
      desk.log(wire(i, { method: 'OPTIONS', callId: `other-${i}` }));
    }
    const state = desk.snapshot();
    expect(state.calls.some((log) => log.sipMessage?.callId === 'dial')).toBe(false);
    expect(state.lines[0]).toMatchObject({
      dn: '0099',
      confirmed: true,
      call: { callId: 'dial', peer: '500', phase: 'failed', errorCode: 486 },
    });
    expect(state.issues[0].sipMessage?.callId).toBe('dial');
  });

  it('follows the local receiving leg of a saved scenario without guessing a DN from a group label', () => {
    const desk = new DeskRun('current', []);
    const from = { from: '011', to: '302', method: 'INVITE', callId: 'inbound', pool: false };
    desk.log(wire(1, { ...from, direction: 'received' }));
    desk.log(wire(2, { ...from, direction: 'sent', responseCode: 200 }));
    desk.log(wire(3, { ...from, method: 'ACK', direction: 'received' }));
    expect(desk.snapshot().lines).toMatchObject([
      { dn: '302', confirmed: false, call: { peer: '011', phase: 'connected' } },
    ]);
  });

  it('rejects samples from other tests and never reopens a final pool on stale ticks', () => {
    const desk = new DeskRun('current', [group]);
    const sample: PoolLoadSample = {
      poolId: 'source',
      elapsedMs: 1000,
      targetCps: 2,
      cps: 2,
      started: 2,
      active: 2,
      peakActive: 2,
      failed: 0,
      final: false,
    };
    desk.sample({ runId: 'other', sample: { ...sample, poolId: 'different' } });
    desk.sample({ runId: 'current', sample });
    desk.sample({ runId: 'current', sample: { ...sample, elapsedMs: 800 } });
    desk.sample({ runId: 'current', sample: { ...sample, final: true, active: 0, succeeded: 2 } });
    desk.sample({ runId: 'current', sample: { ...sample, elapsedMs: 1200 } });
    expect([...desk.snapshot().history]).toEqual([['source', [{ ...sample, final: true, active: 0, succeeded: 2 }]]]);
  });
});
