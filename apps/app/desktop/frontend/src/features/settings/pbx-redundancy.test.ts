import { describe, expect, it } from 'vitest';
import { redundancySettings } from './pbx-redundancy';
import type { PbxInstanceSettings } from './store/app-settings-store';

const backup: PbxInstanceSettings = {
  id: 'second', name: 'B', host: '127.0.0.1', port: '5060', transport: 'UDP', registerInterval: '120',
};
const primary: PbxInstanceSettings = {
  ...backup, id: 'first', name: 'A', port: '5070', registerInterval: '300', registrationPolicy: 'standby', secondaryId: 'second',
};

describe('registration requests', () => {
  it('leaves a single registration unchanged even when other profiles exist', () => {
    expect(redundancySettings(backup, [primary, backup])).toEqual({});
    expect(redundancySettings({ ...backup, registrationPolicy: 'single' }, [primary, backup])).toEqual({});
    expect(redundancySettings({ ...primary, registrationPolicy: 'single', manualFailback: true }, [primary, backup])).toEqual({});
  });

  it('uses the selected endpoint and its expiry without carrying profile identity or security fields', () => {
    const nat = { natBindIp: '127.0.0.1', natSipIp: '192.0.2.10', natSipPort: '05090' };
    expect(redundancySettings({ ...primary, ...nat }, [primary, { ...backup, ...nat, natSipPort: '5090' }])).toEqual({
      registrationPolicy: 'standby', secondaryHost: '127.0.0.1', secondaryPort: 5060,
      secondaryRegisterIntervalSeconds: 120, manualFailback: false,
    });
  });

  it.each([
    [], [primary], [backup, { ...backup, port: '5080' }],
    [{ ...backup, host: 'LOCALHOST.', port: '05070' }], [{ ...backup, host: 'remote.test' }],
    [{ ...backup, registrationPolicy: 'dual' as const, secondaryId: 'first' }],
  ])('refuses missing, ambiguous, duplicate, mixed-scope or nested destinations %#', (...profiles) => {
    expect(() => redundancySettings(primary, profiles)).toThrow(/PBX/i);
  });

  it('requires a bind address in the same loopback scope as both PBXs', () => {
    const natBindIp = '192.0.2.8';
    expect(() => redundancySettings({ ...primary, natBindIp }, [{ ...backup, natBindIp }])).toThrow(/PBX/i);
  });
});
