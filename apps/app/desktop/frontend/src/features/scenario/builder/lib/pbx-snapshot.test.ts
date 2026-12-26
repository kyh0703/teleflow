import { describe, expect, it } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { prepareScenario } from './prepare-scenario';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { getPbxStartEndpoint, matchesPbxProfileSnapshot, resolvePbxProfile, snapshotPbxStartNode } from './pbx-snapshot';

const profile: PbxInstanceSettings = {
  id: 'edge', name: 'PBX', host: 'sip.example.test', port: '', registerInterval: '300', transport: 'WSS',
  wsPath: '/gateway/SIP', tlsServerName: 'edge.example.test', tlsCaFile: '/ca.pem',
  tlsCertFile: '/cert.pem', tlsKeyFile: '/key.pem',
};
const pool = { id: 'pool', type: 'trunkPool', position: { x: 0, y: 0 }, data: { serverId: 'edge', register: false } };

describe('role templates', () => {
  const template = { poolRole: 'uac', template: true, label: 'Queue', color: '#334455', codecs: ['PCMA'] };

  it('does not infer an endpoint for a template, even with a saved profile link', () => {
    const data = { ...template, pbxInstanceId: 'edge' };
    expect(resolvePbxProfile(data, [profile])).toBeUndefined();
    expect(getPbxStartEndpoint(data, [profile])).toBeUndefined();
    expect(snapshotPbxStartNode({ ...pool, type: 'phonePool', data }, [profile]).data).toEqual(template);
  });

  it('prepares a reusable call without retaining credentials, load settings or the previous dial target', () => {
    const json = JSON.stringify({
      nodes: [
        { id: 'root', type: 'phonePool', data: { ...template, pbxHost: 'old.test', register: true, registerAuth: true,
          authPassword: 'secret', useCustomLocalEndpoint: true, localPort: '5070', startDn: '4000', endDn: '4009',
          cps: 2, maxCall: 10, concurrencyCall: 5, valuesCsv: 'dn\n4000', startPaused: true } },
        { id: 'dial', type: 'command', data: { command: 'MakeCall', number: '8000', targetUri: 'sip:8000@old.test', timeout: 3456 } },
        { id: 'cancel', type: 'command', data: { command: 'Cancel' } },
      ],
      edges: [{ source: 'root', target: 'dial' }, { source: 'dial', target: 'cancel' }],
    });
    const { flow, errors } = prepareScenario(json, [profile], getTranslations('en'));
    expect(errors).toEqual([]);
    expect(flow.nodes[0].data).toEqual(template);
    expect(flow.nodes[1].data).toEqual({ command: 'MakeCall', timeout: 3456 });
  });

  it('keeps a configured role bound to its profile with its original load and authentication', () => {
    const data = { poolRole: 'uac', register: true, registerAuth: true, authPassword: 'secret', serverId: 'edge',
      startDn: '0100', endDn: '0110', cps: 2, maxCall: 10, concurrencyCall: 4, localPort: '5062' };
    const saved = snapshotPbxStartNode({ ...pool, type: 'phonePool', data }, [profile]);
    expect(saved.data).toMatchObject({ ...data, pbxHost: profile.host, pbxPort: '443', pbxTransport: 'WSS' });
  });
});

describe('redundant phone registration', () => {
  const primary: PbxInstanceSettings = {
    ...profile, registrationPolicy: 'dual', secondaryId: 'backup', manualFailback: true,
  };
  const backup = { ...profile, id: 'backup', host: 'backup.test', registerInterval: '90' };
  const phone = { ...pool, type: 'phone', data: { register: true, dn: '0100', pbxInstanceId: 'edge' } };
  const pair = {
    registrationPolicy: 'dual', secondaryHost: 'backup.test', secondaryPort: 443,
    secondaryRegisterIntervalSeconds: 90, manualFailback: true,
  };

  it('keeps independent registration on the phone, not the PBX, and validates both saved endpoints', () => {
    const profiles = [profile, backup];
    const terminal = { ...phone, data: { ...phone.data, additionalPbxId: backup.id, monitorEnabled: true, monitorIntervalSeconds: 60,
      monitorFailureLimit: 3, sessionRefreshMethod: 'UPDATE', sessionRefreshIntervalSeconds: 1800 } };
    const saved = snapshotPbxStartNode(terminal, profiles);
    expect(saved.data).toMatchObject({ registrationPolicy: 'independent', secondaryHost: backup.host, secondaryPort: 443,
      secondaryRegisterIntervalSeconds: 90, sessionRefreshMethod: 'UPDATE', monitorEnabled: true });
    expect(matchesPbxProfileSnapshot(saved.data, profile, profiles)).toBe(true);
    expect(matchesPbxProfileSnapshot(saved.data, profile, [profile, { ...backup, host: 'changed.test' }])).toBe(false);
    expect(() => snapshotPbxStartNode(saved, [profile])).toThrow(/PBX/);
    expect(snapshotPbxStartNode(phone, profiles).data).not.toHaveProperty('secondaryHost');
    expect(snapshotPbxStartNode({ ...phone, data: { ...phone.data, registrationPolicy: 'single' } }, [primary, backup]).data)
      .not.toHaveProperty('secondaryHost');
  });

  it('snapshots both destinations for one phone, preserving its single DN and independent expiry', () => {
    const saved = snapshotPbxStartNode(phone, [primary, backup]);
    expect(saved.data).toMatchObject({
      ...pair, dn: '0100', pbxHost: 'sip.example.test', pbxPort: '443', registerIntervalSeconds: 300,
    });
    expect(saved.data).not.toHaveProperty('secondaryId');
    expect(matchesPbxProfileSnapshot(saved.data, primary, [primary, backup])).toBe(true);
    expect(matchesPbxProfileSnapshot(saved.data, primary, [primary, { ...backup, port: '444' }])).toBe(false);
    expect(matchesPbxProfileSnapshot(saved.data, primary, [primary, { ...backup, registerInterval: '91' }])).toBe(false);
    expect(matchesPbxProfileSnapshot(saved.data, primary, [primary])).toBe(false);
    expect(matchesPbxProfileSnapshot(saved.data, { ...primary, manualFailback: false }, [primary, backup])).toBe(false);

    const standalone = { ...saved, data: { ...saved.data, pbxInstanceId: undefined, serverId: undefined } };
    expect(snapshotPbxStartNode(standalone, []).data).toMatchObject(pair);
    const single = snapshotPbxStartNode(saved, [profile]);
    for (const field of Object.keys(pair)) expect(single.data).not.toHaveProperty(field);
  });

  it.each([
    { id: 'missing' }, { host: 'SIP.EXAMPLE.TEST.', port: '0443' }, { port: '65536' }, { host: 'bad host' },
    { registerInterval: '0' }, { registerInterval: '300s' }, { registerInterval: '4294967296' },
    { transport: 'TLS' as const }, { wsPath: '/gateway/sip' }, { tlsServerName: 'other.test' },
    { tlsCaFile: '/other.pem' }, { tlsCertFile: '/other.pem' }, { tlsKeyFile: '/other.key' },
    { natMediaIp: '192.0.2.10' }, { natSymmetricRtp: true },
    { registrationPolicy: 'active-active' as const, secondaryId: 'edge' },
  ])('rejects an incompatible or missing backup %o instead of saving a single endpoint', (patch) => {
    expect(() => snapshotPbxStartNode(phone, [primary, { ...backup, ...patch }])).toThrow(/PBX/i);
  });

  it.each(['phone', 'phonePool'])('requires approval before sending saved %s credentials to a changed PBX', type => {
    const node = { ...phone, type, data: { ...phone.data, registerAuth: true, authPassword: 'secret' } };
    const saved = snapshotPbxStartNode(node, [profile]);
    expect(() => snapshotPbxStartNode(saved, [{ ...profile, host: 'changed.example.test' }])).toThrow(/credentials/i);
    expect(() => snapshotPbxStartNode(saved, [{ ...profile, wsPath: '/other' }])).toThrow(/credentials/i);
    expect(snapshotPbxStartNode(saved, [{ ...profile, name: 'Renamed' }]).data.pbxHost).toBe(profile.host);
  });

  it('removes inline credentials and profile references from every phone snapshot', () => {
    const node = {
      ...phone,
      data: {
        ...phone.data, registerAuth: true, authId: 'alice', authPassword: 'secret',
        registerProfileId: 'profile-secret', registerProfileRevision: 'revision-secret',
      },
    };
    const saved = snapshotPbxStartNode(node, [profile]);
    expect(saved.data).toMatchObject({ registerAuth: true, dn: '0100' });
    expect(saved.data).not.toHaveProperty('authId');
    expect(saved.data).not.toHaveProperty('authPassword');
    expect(saved.data).not.toHaveProperty('registerProfileId');
    expect(saved.data).not.toHaveProperty('registerProfileRevision');
  });

  it('does not silently retarget saved registration consent when a backup is added or replaced', () => {
    const authenticated = { ...phone, data: { ...phone.data, registerAuth: true, authId: 'alice', authPassword: 'secret' } };
    const single = snapshotPbxStartNode(authenticated, [profile]);
    expect(() => snapshotPbxStartNode(single, [primary, backup])).toThrow(/credentials/i);
    const approved = { ...single, data: { ...single.data, ...pair } };
    expect(snapshotPbxStartNode(approved, [primary, backup]).data).toMatchObject(pair);
    expect(() => snapshotPbxStartNode(approved, [primary, { ...backup, host: 'other.test' }])).toThrow(/credentials/i);
    const malformed = { ...approved, data: { ...approved.data, registrationPolicy: 'invalid' } };
    expect(() => snapshotPbxStartNode(malformed, [primary, backup])).toThrow(/credentials/i);
  });

  it.each(['trunk', 'phonePool', 'trunkPool', 'startPool'])('keeps paired settings off %s', type => {
    expect(() => snapshotPbxStartNode({ ...phone, type }, [primary, backup])).toThrow(/phone/i);
  });
});

describe('WebSocket start node snapshots', () => {
  it('keeps an incomplete handset server isolated from the default PBX and its remote port', () => {
    const data = {
      dn: '100', register: false, wsPeerDn: '', wsWebRTC: true, pbxTransport: 'WSS', wsPath: '/sip',
      localIp: '127.0.0.1', localPort: '8443', useCustomLocalEndpoint: true,
      tlsCertFile: '/server.pem', tlsKeyFile: '/server.key',
    };
    const saved = snapshotPbxStartNode({ ...pool, type: 'phone', data }, [profile]);
    expect(saved.data).toEqual(data);
    expect(resolvePbxProfile({ ...data, pbxInstanceId: 'edge' }, [profile])).toBeUndefined();
    expect(getPbxStartEndpoint(saved.data, [profile])).toBe('wss://127.0.0.1:8443/sip');
  });

  it('refreshes the endpoint from a linked profile and keeps SRTP on the terminal', () => {
    const secure = snapshotPbxStartNode({ ...pool, data: { ...pool.data, srtp: true } }, [profile]);
    expect(secure.data).toMatchObject({
      pbxTransport: 'WSS', pbxPort: '443', wsPath: '/gateway/SIP', tlsServerName: 'edge.example.test',
      tlsCaFile: '/ca.pem', tlsCertFile: '/cert.pem', tlsKeyFile: '/key.pem', srtp: true,
    });
    const plain = snapshotPbxStartNode(secure, [{ ...profile, transport: 'WS', port: '8088', wsPath: '/ws' }]);
    expect(plain.data).toMatchObject({ pbxTransport: 'WS', pbxPort: '8088', wsPath: '/ws' });
    expect(plain.data).not.toHaveProperty('srtp');
    expect(plain.data.tlsKeyFile).toBeUndefined();
    expect(snapshotPbxStartNode(plain, [{ ...profile, transport: 'TCP' }]).data.wsPath).toBeUndefined();
  });

  it.each(['WS', 'WSS'])('does not overwrite a standalone %s listener with an unrelated default PBX', (pbxTransport) => {
    const listener = { ...pool, data: { register: false, pbxTransport, wsPath: '/inbound', tlsCertFile: '/cert.pem', tlsKeyFile: '/key.pem' } };
    const { data } = snapshotPbxStartNode(listener, [{ ...profile, transport: 'UDP' }]);
    expect(data).toMatchObject({ pbxTransport, wsPath: '/inbound' });
    expect(data.pbxHost).toBeUndefined();
    expect(data.tlsKeyFile).toBe(pbxTransport === 'WSS' ? '/key.pem' : undefined);
  });

  it('treats missing path and port as defaults but detects a case-only route change', () => {
    const endpoint = { ...profile, transport: 'WS' as const, wsPath: '/', port: '80' };
    const saved = { pbxTransport: 'ws', pbxHost: 'SIP.example.test' };
    expect(matchesPbxProfileSnapshot(saved, endpoint)).toBe(true);
    expect(matchesPbxProfileSnapshot({ ...saved, wsPath: '/Gateway' }, { ...endpoint, wsPath: '/gateway' })).toBe(false);
    const secure = snapshotPbxStartNode(pool, [profile]);
    expect(matchesPbxProfileSnapshot(secure.data, profile)).toBe(true);
    expect(matchesPbxProfileSnapshot(secure.data, { ...profile, tlsCaFile: '/other.pem' })).toBe(false);
  });
});
