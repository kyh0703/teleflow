import { describe, expect, it } from 'vitest';
import type { ActionLog, SIPMessageDetail } from '@/features/execution/types/execution';
import { registrationSnapshot } from './registration-health';

function packet(at: number, type: 'request' | 'response', extra: Partial<SIPMessageDetail> = {}): ActionLog {
  return {
    id: String(at),
    timestamp: at,
    nodeId: '',
    instanceId: 'phone',
    instanceLabel: 'Desk 100',
    message: '',
    level: 'info',
    source: 'sip',
    sipMessage: {
      method: 'REGISTER',
      messageType: type,
      direction: type === 'request' ? 'sent' : 'received',
      from: '100',
      to: '100',
      callId: 'reg',
      cseq: 1,
      branch: 'first',
      ...extra,
    },
  };
}
const contact = { uri: 'sip:100@phone.invalid;transport=ws' };

describe('registrationSnapshot', () => {
  it('keeps separate expiries and registration outcomes for the same DN on two servers', () => {
    const logs = [
      packet(1, 'request', { destinationAddr: '192.0.2.1:5060' }),
      packet(2, 'request', { destinationAddr: '192.0.2.2:5060', callId: 'dr' }),
      packet(3, 'response', {
        sourceAddr: '192.0.2.2:5060',
        callId: 'dr',
        responseCode: 200,
        registrationExpires: 120,
      }),
      packet(4, 'response', { sourceAddr: '192.0.2.1:5060', responseCode: 200, registrationExpires: 30 }),
    ];
    expect(registrationSnapshot(logs, {}, 35000)).toMatchObject([
      { endpoint: '192.0.2.1:5060', status: 'expired', attempts: 1, expiresAt: 30004 },
      { endpoint: '192.0.2.2:5060', status: 'registered', attempts: 1, expiresAt: 120003 },
    ]);
  });
  it('uses only negotiated contact expiry, not requested expiry, and expires on the observed deadline', () => {
    const logs = [
      packet(1000, 'request', { registrationExpires: 3600, registrationContacts: [contact] }),
      packet(2000, 'response', {
        responseCode: 200,
        registrationExpires: 300,
        registrationContacts: [{ ...contact, expires: 60 }],
      }),
    ];
    expect(registrationSnapshot(logs, {}, 3000)[0]).toMatchObject({
      status: 'registered',
      dn: '100',
      negotiatedExpires: 60,
      expiresAt: 62000,
    });
    expect(registrationSnapshot(logs, {}, 62000)[0].status).toBe('expired');
    expect(registrationSnapshot(logs.slice(0, 1), {}, 3000)[0]).not.toHaveProperty('expiresAt');
  });

  it('keeps a 401 challenge separate from errors and counts retries without counting retransmissions', () => {
    const request = packet(1000, 'request', { registrationContacts: [contact] });
    const logs = [
      request,
      { ...request, id: 'duplicate', timestamp: 1100 },
      packet(1200, 'response', { responseCode: 401 }),
      packet(1300, 'request', { cseq: 2, branch: 'retry', registrationContacts: [contact] }),
      packet(1400, 'response', {
        cseq: 2,
        branch: 'retry',
        responseCode: 200,
        registrationContacts: [{ ...contact, expires: 60 }],
      }),
    ];
    expect(registrationSnapshot(logs.slice(0, 3), {}, 1250)[0]).toMatchObject({
      status: 'pending',
      challenges: 1,
      errors: 0,
      attempts: 1,
      retransmissions: 1,
    });
    expect(registrationSnapshot(logs, {}, 1500)[0]).toMatchObject({
      status: 'registered',
      retries: 1,
      attempts: 2,
      errors: 0,
    });
  });

  it('records renewal failures, observed recovery, and contact changes without duplicating a response', () => {
    const logs = [
      packet(1000, 'request', { registrationContacts: [contact] }),
      packet(1100, 'response', { responseCode: 200, registrationContacts: [{ ...contact, expires: 60 }] }),
      packet(40000, 'request', { cseq: 2, branch: 'renew' }),
      packet(41000, 'response', { cseq: 2, branch: 'renew', responseCode: 503, registrationRetryAfter: 10 }),
      packet(52000, 'request', { cseq: 3, branch: 'again', registrationContacts: [{ uri: 'sip:100@new.invalid' }] }),
      packet(53000, 'response', {
        cseq: 3,
        branch: 'again',
        responseCode: 200,
        registrationContacts: [{ uri: 'sip:100@new.invalid', expires: 120 }],
      }),
    ];
    expect(registrationSnapshot(logs.slice(0, 4), {}, 42000)[0]).toMatchObject({
      status: 'failed',
      errors: 1,
      retryAt: 51000,
    });
    const result = registrationSnapshot([...logs, { ...logs[5], id: 'dup', timestamp: 53100 }], {}, 54000)[0];
    expect(result).toMatchObject({
      status: 'registered',
      renewals: 1,
      recoveries: 1,
      contactChanges: 1,
      recoveryMs: 12000,
      expiresAt: 173000,
    });
  });

  it('does not invent expiry for missing or malformed response headers or use another contact binding', () => {
    const req = packet(1000, 'request', { registrationContacts: [contact], registrationExpires: 3600 });
    for (const response of [
      { registrationContacts: [contact] },
      { registrationContacts: [{ ...contact, expiresInvalid: true }], registrationExpires: 3600 },
      { registrationContacts: [{ uri: 'sip:other@else.invalid', expires: 3600 }] },
    ]) {
      expect(
        registrationSnapshot([req, packet(2000, 'response', { responseCode: 200, ...response })], {}, 3000)[0]
          .expiresAt,
      ).toBeUndefined();
    }
  });

  it('accepts unregister only after its successful response and supports registrar direction', () => {
    const logs = [
      packet(1000, 'request', { direction: 'received', registrationContacts: [contact] }),
      packet(1100, 'response', {
        direction: 'sent',
        responseCode: 200,
        registrationContacts: [{ ...contact, expires: 60 }],
      }),
      packet(2000, 'request', {
        direction: 'received',
        cseq: 2,
        branch: 'remove',
        registrationContacts: [{ uri: '*' }],
        registrationExpires: 0,
      }),
      packet(2100, 'response', {
        direction: 'sent',
        cseq: 2,
        branch: 'remove',
        responseCode: 200,
        registrationExpires: 0,
      }),
    ];
    expect(registrationSnapshot(logs.slice(0, 3), {}, 2050)[0].status).toBe('registered');
    expect(registrationSnapshot(logs, {}, 2200)[0].status).toBe('removed');
  });

  it('recognizes successful removal even when the server omits the removed contact', () => {
    const logs = [
      packet(1000, 'request', { registrationContacts: [{ ...contact, expires: 0 }] }),
      packet(1100, 'response', { responseCode: 200 }),
    ];
    expect(registrationSnapshot(logs, {}, 1200)[0].status).toBe('removed');
  });

  it('measures recovery from an observed expired deadline rather than from the last successful response', () => {
    const logs = [
      packet(1000, 'request', { registrationContacts: [contact] }),
      packet(1100, 'response', { responseCode: 200, registrationContacts: [{ ...contact, expires: 1 }] }),
      packet(3000, 'request', { cseq: 2, branch: 'recover', registrationContacts: [contact] }),
      packet(4100, 'response', {
        cseq: 2,
        branch: 'recover',
        responseCode: 200,
        registrationContacts: [{ ...contact, expires: 60 }],
      }),
    ];
    expect(registrationSnapshot(logs, {}, 4200)[0]).toMatchObject({
      status: 'registered',
      recoveries: 1,
      recoveryMs: 2000,
    });
  });

  it('shows multiple contacts and duplicate binding evidence without counting SIP retransmissions as bindings', () => {
    const logs = [
      packet(1000, 'request', { registrationContacts: [contact] }),
      packet(1100, 'response', {
        responseCode: 200,
        registrationContacts: [
          { ...contact, expires: 60 },
          { ...contact, expires: 60 },
          { uri: 'sip:100@other.invalid', expires: 10 },
        ],
      }),
    ];
    expect(registrationSnapshot(logs, {}, 1200)[0]).toMatchObject({
      contactCount: 3,
      duplicateContacts: 1,
      expiresAt: 61100,
    });
  });

  it('preserves independent pool DNs and uses explicit registration failures when no SIP response exists', () => {
    const logs = [packet(1000, 'request'), packet(1100, 'request', { to: '101', from: '101', callId: 'other' })];
    expect(registrationSnapshot(logs, {}, 2000).map((row) => row.dn)).toEqual(['100', '101']);
    expect(
      registrationSnapshot(
        [],
        { phone: { instanceId: 'phone', phase: 'register', status: 'failed', completedAt: 2000 } },
        3000,
      )[0].status,
    ).toBe('failed');
  });
});
