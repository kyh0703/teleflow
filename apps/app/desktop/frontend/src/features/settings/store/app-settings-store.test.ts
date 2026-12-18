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
  useAppSettingsStore.setState({ pbxInstances: [], localPbxProfiles: [], pbxDefaultSeeded: false });
  useAppSettingsStore.persist.clearStorage();
});

function readStoredProfile() {
  const persisted = JSON.parse(localStorage.getItem('teleflow-app-settings') ?? '{}');
  return persisted.state?.localPbxProfiles?.[0];
}

describe('PBX profile persistence', () => {
  it('does not restore the default localhost profile after the user clears every shared profile', async () => {
    localStorage.setItem('teleflow-app-settings', JSON.stringify({ version: 2, state: { locale: 'en', pbxInstances: [] } }));
    await useAppSettingsStore.persist.rehydrate();
    expect(useAppSettingsStore.getState().pbxInstances).toEqual([]);
  });
  it('limits rehydrated browser profiles to shareable settings before any new write', async () => {
    localStorage.setItem('teleflow-app-settings', JSON.stringify({
      version: 2,
      state: { locale: 'ko', pbxInstances: [{
        id: 'legacy', name: 'Office', host: 'office.test', port: '5060', transport: 'UDP', registerInterval: '300',
        authId: 'operator', authPassword: 'secret', otp: '123456', password: 'secret',
      }] },
    }));
    await useAppSettingsStore.persist.rehydrate();
    const { pbxInstances, actions } = useAppSettingsStore.getState();
    expect(pbxInstances[0]).toMatchObject({ id: 'legacy', host: 'office.test' });
    expect(pbxInstances[0]).not.toHaveProperty('authPassword');
    actions.setLocale('en');
    expect(localStorage.getItem('teleflow-app-settings')).not.toMatch(/authId|authPassword|password|otp/);
  });

  it('persists the selected backup by ID and clears the pair when returning to single registration', async () => {
    const { addPbxInstance, updatePbxInstance } = useAppSettingsStore.getState().actions;
    const backup = addPbxInstance({ host: 'secondary.test', registerInterval: '90' });
    const primary = addPbxInstance({
      host: 'primary.test', registrationPolicy: 'dual', secondaryId: backup.id, manualFailback: true,
    });
    const serialized = localStorage.getItem('teleflow-app-settings') ?? '';
    useAppSettingsStore.setState({ pbxInstances: [] });
    localStorage.setItem('teleflow-app-settings', serialized);
    await useAppSettingsStore.persist.rehydrate();
    expect(useAppSettingsStore.getState().pbxInstances[1]).toMatchObject({
      id: primary.id, registrationPolicy: 'dual', secondaryId: backup.id, manualFailback: true,
    });

    updatePbxInstance(primary.id, { registrationPolicy: 'single' });
    const stored = JSON.parse(localStorage.getItem('teleflow-app-settings') ?? '').state.localPbxProfiles[1];
    expect(stored).not.toHaveProperty('secondaryId');
    expect(stored).not.toHaveProperty('manualFailback');
  });

  it('requires reselecting a backup after its destination changes, not after an expiry edit', () => {
    const { addPbxInstance, updatePbxInstance } = useAppSettingsStore.getState().actions;
    const primary = addPbxInstance({ host: 'primary.test' });
    const backup = addPbxInstance({ host: 'backup.test' });
    updatePbxInstance(primary.id, { registrationPolicy: 'standby', secondaryId: backup.id });
    updatePbxInstance(backup.id, { registerInterval: '180' });
    expect(readStoredProfile().secondaryId).toBe(backup.id);
    updatePbxInstance(backup.id, { host: 'unapproved.test' });
    expect(readStoredProfile().registrationPolicy).toBe('standby');
    expect(readStoredProfile()).not.toHaveProperty('secondaryId');
  });

  it('keeps the WSS path and trust settings on disk, then drops only inactive fields on transport changes', () => {
    const { addPbxInstance, updatePbxInstance } = useAppSettingsStore.getState().actions;
    const { id } = addPbxInstance({ host: 'sip.example.test', transport: 'WSS', wsPath: '/sip/ws', ...security });
    expect(readStoredProfile()).toMatchObject({ transport: 'WSS', port: '443', wsPath: '/sip/ws', ...security });

    updatePbxInstance(id, { transport: 'WS' });
    const plain = readStoredProfile();
    expect(plain).toMatchObject({ transport: 'WS', port: '80', wsPath: '/sip/ws', srtp: false });
    expect(Object.keys(plain).some((field) => field.startsWith('tls'))).toBe(false);

    updatePbxInstance(id, { port: '8088' });
    updatePbxInstance(id, { transport: 'TCP' });
    expect(readStoredProfile()).toMatchObject({ transport: 'TCP', port: '8088' });
    expect(readStoredProfile()).not.toHaveProperty('wsPath');
  });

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