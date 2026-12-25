import { describe, expect, it } from 'vitest';
import type { PoolLoadSample } from '@/features/execution/components/pool-load-monitor';
import type { RegistrationItem, RegistrationSummary, SIPMessageDetail } from '@/features/execution/types/execution';
import { nextTraffic, trafficKey } from '@/features/execution/lib/rtp-traffic';
import { DeskRun, recordingTarget } from './live-desk-model';

const group = { id: 'source', startDn: '0099', endDn: '0100' };
const registrar = '10.0.0.5:5060';

function accepted(dn: string, expires = 300): RegistrationItem {
  return { dn, status: 'registered', code: 200, reason: 'OK', authUser: dn, registrar, expires };
}

function rejected(dn: string, code = 403, reason = 'Forbidden'): RegistrationItem {
  return { dn, status: 'failed', code, reason, authUser: dn, registrar, expires: 0 };
}

function summary(
  instanceId: string,
  counts: Pick<RegistrationSummary, 'total' | 'registered' | 'failed' | 'done'>,
  items: RegistrationItem[],
): Record<string, RegistrationSummary> {
  return { [instanceId]: { instanceId, ...counts, items: Object.fromEntries(items.map((item) => [item.dn, item])) } };
}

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
  it('takes per-DN results and group counters from the reported registrations, never from REGISTER logs', () => {
    const desk = new DeskRun('current', [group]);
    desk.log(wire(1, {}));
    desk.log(wire(2, { responseCode: 401 }));
    desk.log(wire(3, { cseq: 2 }));
    desk.log(wire(4, { cseq: 2, responseCode: 200 }));
    const observed = desk.snapshot();
    expect(observed.confirmed).toBe(0);
    expect(observed.lines.map((line) => [line.confirmed, line.registration])).toEqual([
      [false, undefined],
      [false, undefined],
    ]);
    expect(observed.groupRegistrations.get('source')).toEqual({ total: 2, confirmed: 0, failed: 0, done: false });

    const results = summary('source', { total: 2, registered: 1, failed: 1, done: true }, [accepted('0099'), rejected('0100')]);
    expect(desk.register(results, 1000)).toBe(true);
    expect(desk.register(results, 9000)).toBe(false);
    const state = desk.snapshot();
    expect(state.confirmed).toBe(1);
    expect(state.allRegistered).toBe(false);
    expect(state.lines).toMatchObject([
      {
        dn: '0099', confirmed: true,
        registration: { status: 'registered', code: 200, endpoint: registrar, expiresAt: 301_000, callId: 'reg' },
      },
      { dn: '0100', confirmed: false, registration: { status: 'failed', code: 403, endpoint: registrar } },
    ]);
    expect(state.lines[1].registration?.expiresAt).toBeUndefined();
    expect(state.groupRegistrations.get('source')).toEqual({
      total: 2, confirmed: 1, failed: 1, done: true, rejection: { dn: '0100', code: 403, reason: 'Forbidden' },
    });
  });

  it('keeps exact counts and every DN of a pool larger than the retained SIP trace', () => {
    const pool = { id: 'pool', startDn: '1000', endDn: '1699' };
    const dns = Array.from({ length: 700 }, (_, offset) => String(1000 + offset));
    const desk = new DeskRun('current', [pool]);
    desk.register(summary('pool', { total: 700, registered: 256, failed: 0, done: false }, dns.slice(0, 256).map((dn) => accepted(dn))), 1000);
    expect(desk.snapshot()).toMatchObject({ confirmed: 256, allRegistered: false });
    expect(desk.snapshot().lines.filter((line) => line.confirmed)).toHaveLength(256);
    desk.register(summary('pool', { total: 700, registered: 700, failed: 0, done: true }, dns.map((dn) => accepted(dn))), 2000);
    expect(desk.snapshot()).toMatchObject({ confirmed: 700, registrations: 700, allRegistered: true });
    expect(desk.snapshot().lines.filter((line) => line.registration?.status === 'registered')).toHaveLength(700);
    expect(desk.snapshot().groupRegistrations.get('pool')).toEqual({ total: 700, confirmed: 700, failed: 0, done: true });

    const denied = new DeskRun('current', [pool]);
    denied.register(summary('pool', { total: 700, registered: 699, failed: 1, done: true },
      dns.map((dn) => (dn === '1057' ? rejected(dn) : accepted(dn)))), 1000);
    const failed = denied.snapshot();
    expect(failed).toMatchObject({ confirmed: 699, allRegistered: false });
    expect(failed.lines[57]).toMatchObject({ dn: '1057', confirmed: false, registration: { status: 'failed', code: 403 } });
    expect(failed.groupRegistrations.get('pool')).toMatchObject({
      total: 700, confirmed: 699, failed: 1, done: true, rejection: { dn: '1057', code: 403 },
    });
  });

  it('follows refresh expiry, a rejected refresh and unregister from later REGISTER logs without recounting', () => {
    const desk = new DeskRun('current', [group]);
    desk.register(summary('source', { total: 2, registered: 2, failed: 0, done: true }, [accepted('0099', 60), accepted('0100', 60)]), 1000);
    expect(desk.snapshot().lines[0].registration).toMatchObject({ status: 'registered', expiresAt: 61_000 });

    desk.log(wire(5000, { cseq: 2 }));
    desk.log(wire(5001, { cseq: 2, responseCode: 200, registrationExpires: 120 }));
    expect(desk.snapshot().lines[0].registration).toMatchObject({
      status: 'registered', expiresAt: 170_010, callId: 'reg', endpoint: registrar,
    });

    desk.log(wire(5002, { cseq: 3, registrationContacts: [{ uri: 'sip:0099@local', expires: 0 }] }));
    desk.log(wire(5003, { cseq: 3, responseCode: 200 }, 'other'));
    desk.log(wire(5004, { cseq: 2, responseCode: 200 }));
    expect(desk.snapshot().lines[0].registration?.status).toBe('registered');
    desk.log(wire(5005, { cseq: 3, responseCode: 200 }));
    expect(desk.snapshot().lines[0]).toMatchObject({ confirmed: true, registration: { status: 'removed' } });

    const refresh = { from: '0100', to: '0100', callId: 'refresh', cseq: 7 };
    desk.log(wire(5006, refresh));
    desk.log(wire(5007, { ...refresh, responseCode: 401 }));
    expect(desk.snapshot().lines[1].registration?.status).toBe('registered');
    desk.log(wire(5008, { ...refresh, cseq: 8 }));
    desk.log(wire(5009, { ...refresh, cseq: 8, responseCode: 403 }));
    expect(desk.snapshot().lines[1]).toMatchObject({ confirmed: true, registration: { status: 'failed', code: 403 } });
    expect(desk.snapshot()).toMatchObject({ confirmed: 2, allRegistered: true });
  });

  it('files a terminal 407 as registration evidence once the result reports it', () => {
    const desk = new DeskRun('current', [group]);
    const challenge = { from: '0100', to: '0100', callId: 'denied' };
    desk.log(wire(1, challenge));
    desk.log(wire(2, { ...challenge, responseCode: 407 }));
    expect(desk.snapshot().issues).toEqual([]);

    desk.register(summary('source', { total: 2, registered: 0, failed: 1, done: true }, [
      rejected('0100', 407, 'Proxy Authentication Required'),
    ]), 1000);
    const state = desk.snapshot();
    expect(state.issues.map((log) => [log.sipMessage?.callId, log.sipMessage?.responseCode])).toEqual([['denied', 407]]);
    expect(state.groupRegistrations.get('source')?.rejection).toEqual({
      dn: '0100', code: 407, reason: 'Proxy Authentication Required', callId: 'denied',
    });
  });

  it('reports the registering phones of a saved scenario that are not desk groups', () => {
    const desk = new DeskRun('current', []);
    desk.register(summary('phone', { total: 1, registered: 1, failed: 0, done: true }, [accepted('0200')]), 1000);
    const state = desk.snapshot();
    expect(state.lines).toMatchObject([{ instanceId: 'phone', dn: '0200', confirmed: true }]);
    expect(state).toMatchObject({ confirmed: 1, allRegistered: true });
  });

  it('still follows from logs the registrations that TeleFlow accepts as the registrar', () => {
    const desk = new DeskRun('current', []);
    const peer = { from: '302', to: '302', callId: 'peer', pool: false };
    desk.log(wire(1, { ...peer, direction: 'received' }));
    desk.log(wire(2, { ...peer, direction: 'sent', responseCode: 200, registrationExpires: 3600 }));
    expect(desk.snapshot()).toMatchObject({ confirmed: 1, registrations: 1, allRegistered: true });
    expect(desk.snapshot().lines).toMatchObject([
      { dn: '302', confirmed: true, registration: { status: 'registered', code: 200, callId: 'peer', expiresAt: 3_600_020 } },
    ]);
  });

  it('preserves the last call and registration evidence for a DN after its trace rolls off', () => {
    const desk = new DeskRun('current', [group]);
    desk.log(wire(1, {}));
    desk.log(wire(2, { responseCode: 200 }));
    desk.register(summary('source', { total: 2, registered: 1, failed: 0, done: false }, [accepted('0099')]), 20);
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
      registration: { status: 'registered', callId: 'reg' },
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
