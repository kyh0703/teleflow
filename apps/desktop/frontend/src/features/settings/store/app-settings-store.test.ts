import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { useAppSettingsStore } from './app-settings-store';

vi.hoisted(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  });
});

afterAll(() => vi.unstubAllGlobals());

const security = {
  tlsServerName: 'pbx.example.test',
  tlsCaFile: '/certs/trust.pem',
  tlsCertFile: '/certs/listener.pem',
  tlsKeyFile: '/certs/listener.key',
  srtp: true,
};

const natSettings = {
  natBindIp: ' 127.0.0.1 ',
  natSipIp: ' 2001:0DB8:0000::12 ',
  natSipPort: ' 05080 ',
  natMediaIp: ' 198.51.100.25 ',
  natSymmetricRtp: true,
};

afterEach(() => {
  useAppSettingsStore.setState({ pbxInstances: [] });
  useAppSettingsStore.persist.clearStorage();
});

function readStoredProfile() {
  const persisted = JSON.parse(localStorage.getItem('teleflow-app-settings') ?? '{}');
  return persisted.state?.pbxInstances?.[0];
}

describe('PBX profile persistence', () => {
  it('persists TLS credentials as paths with the default TLS port', () => {
    useAppSettingsStore.getState().actions.addPbxInstance({
      host: 'sip.example.test',
      transport: 'TLS',
      ...security,
    });

    expect(readStoredProfile()).toMatchObject({
      host: 'sip.example.test',
      port: '5061',
      transport: 'TLS',
      tlsServerName: 'pbx.example.test',
      tlsCaFile: '/certs/trust.pem',
      tlsCertFile: '/certs/listener.pem',
      tlsKeyFile: '/certs/listener.key',
      srtp: true,
    });
  });

  it('keeps an explicit port but removes TLS settings when switching to TCP', () => {
    const { addPbxInstance, updatePbxInstance } = useAppSettingsStore.getState().actions;
    const { id } = addPbxInstance({ transport: 'TLS', port: '5060', ...security });

    updatePbxInstance(id, { transport: 'TCP' });

    const profile = readStoredProfile();
    expect(profile).toMatchObject({ port: '5060', transport: 'TCP', srtp: false });
    expect(profile).not.toHaveProperty('tlsServerName');
    expect(profile).not.toHaveProperty('tlsCaFile');
    expect(profile).not.toHaveProperty('tlsCertFile');
    expect(profile).not.toHaveProperty('tlsKeyFile');
  });

  it('retains NAT overrides after rehydrating and changing transport', async () => {
    const { addPbxInstance, updatePbxInstance } = useAppSettingsStore.getState().actions;
    const { id } = addPbxInstance({ host: 'pbx.example.test', ...natSettings });
    const serialized = localStorage.getItem('teleflow-app-settings') ?? '';

    useAppSettingsStore.setState({ pbxInstances: [] });
    localStorage.setItem('teleflow-app-settings', serialized);
    await useAppSettingsStore.persist.rehydrate();
    expect(useAppSettingsStore.getState().pbxInstances[0]).toMatchObject({
      id,
      natBindIp: '127.0.0.1',
      natSipIp: '2001:db8::12',
      natSipPort: '5080',
      natMediaIp: '198.51.100.25',
      natSymmetricRtp: true,
    });

    updatePbxInstance(id, { transport: 'TCP' });
    expect(readStoredProfile()).toMatchObject({
      transport: 'TCP',
      natBindIp: '127.0.0.1',
      natSipIp: '2001:db8::12',
      natSipPort: '5080',
      natMediaIp: '198.51.100.25',
      natSymmetricRtp: true,
    });
  });

  it('omits cleared NAT overrides from the persisted profile', () => {
    const { addPbxInstance, updatePbxInstance } = useAppSettingsStore.getState().actions;
    const { id } = addPbxInstance({ host: 'pbx.example.test', ...natSettings });

    updatePbxInstance(id, {
      natBindIp: ' ',
      natSipIp: '',
      natSipPort: '',
      natMediaIp: '',
      natSymmetricRtp: false,
    });

    const profile = readStoredProfile();
    expect(profile.host).toBe('pbx.example.test');
    for (const field of Object.keys(natSettings)) {
      expect(profile).not.toHaveProperty(field);
    }
  });
});