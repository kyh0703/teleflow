import { describe, expect, it } from 'vitest';
import { connection, lineRequest, readState } from './phone-session';

const profile = {
  id: 'test',
  name: 'Lab',
  host: 'pbx.example.test',
  port: '443',
  transport: 'WSS' as const,
  registerInterval: '60',
  wsPath: '/sip',
  tlsServerName: 'pbx.example.test',
  natSipPort: '8050',
};
describe('operator sessions', () => {
  it('uses two independent contacts and sends the selected monitoring and refresh parameters', () => {
    const target = { ...profile, natSipPort: undefined, tlsCertFile: '/lab.pem', tlsKeyFile: '/lab.key' };
    const second = { ...target, id: 'remote', host: 'second.example.test', registerInterval: '180' };
    const account = { dn: '4100', auth: '', password: '', record: false };
    const options = { monitorEnabled: true, monitorIntervalSeconds: 15, monitorFailureLimit: 2, sessionRefreshMethod: 'OPTIONS' as const, sessionRefreshIntervalSeconds: 600 };
    expect(lineRequest(target, account, [target, second], options, second.id)).toMatchObject({
      ...options, registrationPolicy: 'independent', secondaryHost: second.host, secondaryPort: 443,
      secondaryRegisterIntervalSeconds: 180, manualFailback: false,
    });
    expect(lineRequest(target, account, [target, second], {})).not.toHaveProperty('secondaryHost');
    expect(() => lineRequest(target, account, [target], options, second.id)).toThrow('backupMissing');
  });
  it('registers a dual endpoint as one recorded line and fails closed if its peer is missing', () => {
    const main = {
      ...profile,
      transport: 'UDP' as const,
      wsPath: undefined,
      tlsServerName: undefined,
      natSipPort: undefined,
      registrationPolicy: 'dual' as const,
      secondaryId: 'dr',
      port: '5060',
    };
    const backup = {
      ...main,
      id: 'dr',
      host: 'backup.example.test',
      registrationPolicy: 'single' as const,
      secondaryId: undefined,
      registerInterval: '120',
    };
    const account = { dn: '4000', auth: '', password: '', record: true };
    expect(lineRequest(main, account, [main, backup])).toMatchObject({
      extension: '4000',
      recordAudio: true,
      registrationPolicy: 'dual',
      secondaryHost: 'backup.example.test',
      secondaryPort: 5060,
      secondaryRegisterIntervalSeconds: 120,
    });
    expect(() => lineRequest(main, account, [main])).toThrow();
  });
  it('preserves the PBX path, authentication identity and recording consent separately from OPTIONS', () => {
    const first = lineRequest(profile, { dn: ' 4000 ', password: 'secret', auth: '', record: true }, [profile]);
    expect(first).toMatchObject({
      extension: '4000',
      authId: '4000',
      recordAudio: true,
      pbxPort: 443,
      wsPath: '/sip',
      registerIntervalSeconds: 60,
    });
    expect(connection(profile)).toMatchObject({
      host: 'pbx.example.test',
      transport: 'WSS',
      port: 443,
      wsPath: '/sip',
    });
    expect(JSON.stringify(connection(profile))).not.toContain('secret');
  });
  it('does not expose commands for unknown transitions or unrelated event payloads', () => {
    expect(readState({ phase: 'connected', instanceId: 4 })).toBeUndefined();
    expect(readState({ phase: 'complete', instanceId: '4000' })).toBeUndefined();
    expect(
      readState({ phase: 'incoming', instanceId: '4000', peer: '5000', sipCallId: 'wire', password: 'secret' }),
    ).toEqual({ phase: 'incoming', instanceId: '4000', peer: '5000', sipCallId: 'wire', error: '' });
  });
});
