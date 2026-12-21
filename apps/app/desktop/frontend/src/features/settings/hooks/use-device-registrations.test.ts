import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceRequest } from '../../../../bindings/teleflow/internal/adapters/sip/diago/models';

const mocks = vi.hoisted(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
    clear: () => entries.clear(),
    key: (index: number) => [...entries.keys()][index] ?? null,
    get length() { return entries.size; },
  });
  return {
    entries,
    start: vi.fn(),
    stop: vi.fn(),
    invalidate: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  DeviceRegistrations: vi.fn(),
  StartDeviceRegistration: mocks.start,
  StopDeviceRegistration: mocks.stop,
}));

vi.mock('@/lib/query-client', () => ({
  default: { invalidateQueries: mocks.invalidate },
  runTransientMutation: (_key: unknown, operation: () => Promise<unknown>) => operation(),
}));

import {
  getPbxRegistrationPreference,
  isPbxRegistrationRequired,
  setDeviceRegistration,
  setPbxRegistrationRequired,
} from './use-device-registrations';

const request = {
  profile: { host: 'pbx.test', port: 5060, transport: 'UDP' },
  deviceId: '100',
  authId: 'auth-100',
  password: 'private-password',
  interval: 300,
} satisfies DeviceRequest;

beforeEach(() => {
  mocks.entries.clear();
  mocks.start.mockReset();
  mocks.stop.mockReset();
  mocks.invalidate.mockClear();
  setPbxRegistrationRequired('office', undefined);
});

afterEach(() => {
  setPbxRegistrationRequired('office', undefined);
});

describe('PBX registration requirement', () => {
  it('keeps required intent when registration start fails before a status is available', async () => {
    mocks.start.mockRejectedValueOnce(new Error('license required'));

    await expect(setDeviceRegistration('office', request)).rejects.toThrow('license required');

    expect(getPbxRegistrationPreference('office')).toBe(true);
    expect(isPbxRegistrationRequired('office')).toBe(true);
    expect([...mocks.entries.values()].join('')).not.toContain('private-password');
  });

  it('clears required intent only after unregister succeeds', async () => {
    setPbxRegistrationRequired('office', true);
    mocks.stop.mockRejectedValueOnce(new Error('stop failed'));

    await expect(setDeviceRegistration('office')).rejects.toThrow('stop failed');
    expect(isPbxRegistrationRequired('office')).toBe(true);

    mocks.stop.mockResolvedValueOnce(undefined);
    await setDeviceRegistration('office');

    expect(getPbxRegistrationPreference('office')).toBe(false);
    expect(isPbxRegistrationRequired('office')).toBe(false);

  });
});
