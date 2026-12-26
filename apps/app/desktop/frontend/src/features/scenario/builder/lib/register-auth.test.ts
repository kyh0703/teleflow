import type { Node } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { normalizePbxInstance } from '@/features/settings/store/app-settings-store';
import { registersWithPbx, withRegisterAuth } from './register-auth';

function node(type: string, data: Record<string, unknown>): Node {
  return { id: 'start', type, position: { x: 0, y: 0 }, data };
}

const registering: [string, Node][] = [
  ['a phone', node('phone', { dn: '0200', register: true })],
  ['a legacy SIP instance', node('sipInstance', { dn: '0200' })],
  ['a phone pool', node('phonePool', { startDn: '1000', endDn: '1099', register: true })],
  ['a legacy start pool', node('startPool', { startDn: '1000', endDn: '1099' })],
];
const others: [string, Node][] = [
  ['a WebSocket server phone', node('phone', { dn: '0200', wsPeerDn: '0300' })],
  ['a loopback peer', node('phone', { dn: '0200', loopbackPeerId: 'other' })],
  ['a legacy SIP instance that does not register', node('sipInstance', { dn: '0200', register: false })],
  ['a phone pool that does not register', node('phonePool', { startDn: '1000', endDn: '1099', register: false })],
  ['a trunk', node('trunk', { ani: '0100888' })],
  ['a trunk pool', node('trunkPool', { ani: '0100888' })],
  ['a role template', node('phonePool', { template: true, poolRole: 'uac' })],
  ['a command', node('command', { command: 'MakeCall' })],
];

describe('registersWithPbx', () => {
  it.each(registering)('includes %s', (_name, start) => expect(registersWithPbx(start)).toBe(true));
  it.each(others)('leaves out %s', (_name, start) => expect(registersWithPbx(start)).toBe(false));
});

describe('withRegisterAuth', () => {
  it.each(registering)('turns authentication on and off for %s', (_name, start) => {
    const on = withRegisterAuth(start, true, []);
    expect(on.data).toEqual({ ...start.data, register: true, registerAuth: true });
    expect(withRegisterAuth(on, false, []).data).toEqual({ ...start.data, register: true, registerAuth: false });
  });

  it.each(others)('never touches %s', (_name, start) => {
    expect(withRegisterAuth(start, true, [])).toBe(start);
    expect(withRegisterAuth(start, false, [])).toBe(start);
  });

  it('returns the same node when it already has the requested state', () => {
    const on = node('phone', { dn: '0200', register: true, registerAuth: true });
    const off = node('phone', { dn: '0200', register: true });
    expect(withRegisterAuth(on, true, [])).toBe(on);
    expect(withRegisterAuth(off, false, [])).toBe(off);
  });

  it('approves both addresses of a redundant PBX together with authentication', () => {
    const backup = normalizePbxInstance({ id: 'backup', name: 'Backup', host: 'secondary.test', port: '5070' }, 1);
    const primary = normalizePbxInstance(
      { id: 'primary', name: 'Primary', host: 'primary.test', port: '5070', registrationPolicy: 'standby', secondaryId: 'backup' },
      0,
    );
    const start = node('phone', { dn: '0200', register: true, pbxInstanceId: 'primary' });

    expect(withRegisterAuth(start, true, [primary, backup]).data).toMatchObject({
      registerAuth: true,
      registrationPolicy: 'standby',
      pbxHost: 'primary.test',
      secondaryHost: 'secondary.test',
      secondaryPort: 5070,
    });
  });
});
