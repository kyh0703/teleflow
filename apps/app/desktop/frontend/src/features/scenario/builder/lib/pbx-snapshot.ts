import type { Node } from '@xyflow/react';
import {
  getPbxNatSettings,
  getPbxPort,
  getPbxSecuritySettings,
  getPbxWebSocketPath,
  isValidWebSocketPath,
  isWebSocketTransport,
  normalizePbxPemPath,
  PBX_PEM_PATH_FIELDS,
} from '@/features/settings/pbx-profile';
import { pbxConnectionEn, type PbxConnectionCopy } from '@/features/settings/pbx-connection-messages';
import {
  isSingleRegistration, registrationTargets, resolveRedundancy, savedRedundancy, type PbxRedundancySettings,
} from '@/features/settings/pbx-redundancy';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { isPhoneNodeType, isRoleTemplate, isStartSourceNodeType, isWebSocketServer, START_POOL_TYPE } from '../types/scenario';
import { templateRoot } from './role-template';

export type PbxNatProfile = Pick<PbxInstanceSettings, 'id' | 'host' | 'natSipIp' | 'registrationPolicy'>;
type Profile = PbxNatProfile & Partial<PbxInstanceSettings>;

function getStringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function getLinkedPbxProfileId(data: Record<string, unknown>): string {
  if (isWebSocketServer(data) || isRoleTemplate(START_POOL_TYPE, data)) return '';
  return getStringValue(data.pbxInstanceId) || getStringValue(data.serverId);
}

export function resolvePbxProfile<T extends PbxNatProfile>(
  data: Record<string, unknown>, profiles: readonly T[], hasSnapshot?: boolean
): T | undefined {
  if (isWebSocketServer(data) || isRoleTemplate(START_POOL_TYPE, data)) return undefined;
  const id = getLinkedPbxProfileId(data);
  const linked = id ? profiles.find((profile) => profile.id === id) : undefined;
  if (linked) return getStringValue(linked.host) || !isSingleRegistration(linked.registrationPolicy) ? linked : undefined;
  if ((hasSnapshot ?? hasPbxSnapshot(data)) || (id && data.registerAuth)) return undefined;

  let onlyProfile: T | undefined;
  for (const profile of profiles) {
    if (!profile.host.trim()) continue;
    if (onlyProfile) return undefined;
    onlyProfile = profile;
  }
  return onlyProfile;
}

function hasPbxSnapshot(
  data: Record<string, unknown>,
  host = getStringValue(data.pbxHost),
  transport = getStringValue(data.pbxTransport).toUpperCase()
): boolean {
  return Boolean(
    host || transport === 'TLS' || isWebSocketTransport(transport) || data.natSymmetricRtp === true ||
    getStringValue(data.natBindIp) || getStringValue(data.natSipIp) || getStringValue(data.natMediaIp) ||
    getStringValue(data.natSipPort) || typeof data.natSipPort === 'number' ||
    !isSingleRegistration(data.registrationPolicy) || data.secondaryHost !== undefined || data.secondaryPort !== undefined
  );
}

export function getPbxStartEndpoint(data: Record<string, unknown>, profiles: readonly PbxInstanceSettings[]): string | undefined {
  if (isRoleTemplate(START_POOL_TYPE, data)) return;
  if (isWebSocketServer(data)) {
    const protocol = getStringValue(data.pbxTransport).toLowerCase();
    const path = getStringValue(data.wsPath) || '/';
    const port = Number(data.localPort);
    if (!isWebSocketTransport(protocol) || !isValidWebSocketPath(path) || !Number.isInteger(port) || port < 1 || port > 65535) return;
    return `${protocol}://127.0.0.1:${port}${path}`;
  }
  const profile = resolvePbxProfile(data, profiles);
  const host = profile ? profile.host.trim() : getStringValue(data.pbxHost);
  if (!host || (profile && !isWebSocketTransport(profile.transport))) return undefined;

  const transport = profile?.transport || getStringValue(data.pbxTransport).toUpperCase() || 'UDP';
  const port = getPbxPort(profile ? profile.port : getStringValue(data.pbxPort), transport);
  const path = getPbxWebSocketPath(profile ? profile.wsPath : getStringValue(data.wsPath), transport);
  return `${host}:${port}${path ?? ''} · ${transport}`;
}

export function getEffectivePbxNatSipIp(data: Record<string, unknown>, profiles?: readonly PbxNatProfile[]): string {
  if (isRoleTemplate(START_POOL_TYPE, data)) return '';
  const profile = profiles?.length ? resolvePbxProfile(data, profiles) : undefined;
  return getStringValue(profile ? profile.natSipIp : data.natSipIp);
}

function linkedRegistration(data: Record<string, unknown>, profile: Profile, profiles: readonly Profile[], bind?: string) {
  const additionalId = getStringValue(data.additionalPbxId);
  if (additionalId || data.registrationPolicy === 'single') return registrationTargets(profile, profiles, additionalId, bind);
  if (data.registrationPolicy === 'independent') return savedRedundancy(data);
  return resolveRedundancy(profile, profiles, bind);
}

export function nodeRegistration(node: Node, profile: Profile | undefined, profiles: readonly Profile[]) {
  const { data } = node;
  const bind = data.useCustomLocalEndpoint === true ? getStringValue(data.localIp) : undefined;
  const pairing = profile ? linkedRegistration(data, profile, profiles, bind) : savedRedundancy(data);
  if (pairing.issue) return pairing;
  if (isSingleRegistration(pairing.settings.registrationPolicy)) {
    if (profile && data.register !== false && data.registerAuth && getStringValue(data.pbxHost) &&
        !matchesPrimaryEndpoint(data, profile)) {
      return { issue: 'singleConsentRequired', settings: pairing.settings } as const;
    }
    return pairing;
  }
  if (!isPhoneNodeType(node.type) || data.register === false || data.loopbackPeerId || isWebSocketServer(data)) {
    return { issue: 'pairPhoneOnly', settings: undefined } as const;
  }
  if (profile && data.registerAuth) {
    const approved = savedRedundancy(data).settings;
    if (!approved?.registrationPolicy || !matchesPrimaryEndpoint(data, profile) ||
      approved.secondaryHost?.toLowerCase() !== pairing.settings.secondaryHost?.toLowerCase() ||
      approved.secondaryPort !== pairing.settings.secondaryPort) {
      return { issue: 'pairConsentRequired', settings: pairing.settings } as const;
    }
  }
  return pairing;
}

export function pbxProfileFields(profile: PbxInstanceSettings, settings: PbxRedundancySettings) {
  return {
    pbxInstanceId: profile.id,
    serverId: profile.id,
    pbxHost: profile.host.trim(),
    pbxPort: getPbxPort(profile.port, profile.transport),
    pbxTransport: profile.transport,
    wsPath: getPbxWebSocketPath(profile.wsPath, profile.transport),
    registerIntervalSeconds: Number.parseInt(profile.registerInterval || '300', 10) || 300,
    ...getPbxSecuritySettings(profile.transport, profile),
    ...getPbxNatSettings(profile),
    ...settings,
  };
}

export function snapshotPbxStartNode(
  node: Node, profiles: readonly PbxInstanceSettings[], copy: PbxConnectionCopy = pbxConnectionEn
): Node {
  if (!isStartSourceNodeType(node.type)) return node;
  if (isRoleTemplate(node.type, node.data)) return templateRoot(node);

  const data = { ...node.data };
  if (isPhoneNodeType(node.type)) {
    delete data.authId;
    delete data.authPassword;
    delete data.registerProfileId;
    delete data.registerProfileRevision;
  }
  if (isWebSocketServer(data)) {
    if (data.wsPeerDn === undefined) data.wsPeerDn = '';
    if (data.tlsCertFile !== undefined) data.tlsCertFile = normalizePbxPemPath(data.tlsCertFile);
    if (data.tlsKeyFile !== undefined) data.tlsKeyFile = normalizePbxPemPath(data.tlsKeyFile);
    return { ...node, data };
  }
  const host = getStringValue(data.pbxHost);
  const transport = getStringValue(data.pbxTransport).toUpperCase();
  const hasSnapshot = hasPbxSnapshot(data, host, transport);
  const profile = resolvePbxProfile(data, profiles, hasSnapshot);
  const pairing = nodeRegistration(node, profile, profiles);
  if (pairing.issue) throw new Error(copy[pairing.issue]);

  if (data.register === false) delete data.registerAuth;
  if (!isPhoneNodeType(node.type) && !data.registerAuth) {
    delete data.authId;
    delete data.authPassword;
  }

  if (profile) {
    if (!pairing.settings.registrationPolicy) {
      delete data.registrationPolicy;
      delete data.secondaryHost;
      delete data.secondaryPort;
      delete data.secondaryRegisterIntervalSeconds;
      delete data.manualFailback;
    }
    Object.assign(data, pbxProfileFields(profile, pairing.settings));
    if (profile.transport !== 'TLS' && profile.transport !== 'WSS') delete data.srtp;
    return { ...node, data };
  }
  if (!hasSnapshot) {
    delete data.pbxHost;
    delete data.pbxPort;
    delete data.pbxTransport;
    delete data.pbxOutboundProxy;
    delete data.registerIntervalSeconds;
    delete data.tlsServerName;
    delete data.tlsCaFile;
    delete data.tlsCertFile;
    delete data.tlsKeyFile;
    delete data.srtp;
  } else {
    if (transport === 'WS') {
      Object.assign(data, getPbxSecuritySettings(transport, {}));
      delete data.srtp;
    } else {
      for (const field of PBX_PEM_PATH_FIELDS) {
        if (data[field] !== undefined) data[field] = normalizePbxPemPath(data[field]);
      }
    }
    if ((transport === 'TLS' && host) || isWebSocketTransport(transport)) {
      data.pbxPort = getPbxPort(getStringValue(data.pbxPort), transport);
    }
  }

  if (!isWebSocketTransport(transport)) {
    delete data.wsPath;
  } else if (data.wsPath === undefined || data.wsPath === '') {
    data.wsPath = '/';
  }
  Object.assign(data, getPbxNatSettings(data));

  return { ...node, data };
}

export function matchesPbxProfileSnapshot(
  data: Record<string, unknown>, profile: PbxInstanceSettings, profiles: readonly PbxInstanceSettings[] = []
): boolean {
  if (isRoleTemplate(START_POOL_TYPE, data)) return false;
  const pairing = linkedRegistration(data, profile, profiles);
  if (pairing.issue || !matchesPrimaryEndpoint(data, profile)) return false;
  const saved = savedRedundancy(data);
  if (saved.issue) return false;
  const expected = pairing.settings;
  const actual = saved.settings;
  return (actual.registrationPolicy ?? 'single') === (expected.registrationPolicy ?? 'single') &&
    actual.secondaryHost?.toLowerCase() === expected.secondaryHost?.toLowerCase() &&
    actual.secondaryPort === expected.secondaryPort &&
    actual.secondaryRegisterIntervalSeconds === expected.secondaryRegisterIntervalSeconds &&
    (actual.manualFailback ?? false) === (expected.manualFailback ?? false);
}

function matchesPrimaryEndpoint(data: Record<string, unknown>, profile: Profile): boolean {
  const host = profile.host.trim().toLowerCase();
  const transport = getStringValue(data.pbxTransport).toUpperCase() || 'UDP';
  if (!host || !profile.transport || getStringValue(data.pbxHost).toLowerCase() !== host || transport !== profile.transport ||
    getPbxPort(getStringValue(data.pbxPort), transport).replace(/^0+/, '') !== getPbxPort(profile.port, profile.transport).replace(/^0+/, '')) {
    return false;
  }

  const path = getPbxWebSocketPath(profile.wsPath, transport);
  if (path) {
    if (!isValidWebSocketPath(path) || (data.wsPath !== undefined && typeof data.wsPath !== 'string') ||
      (data.wsPath || '/') !== path) return false;
  } else if (data.wsPath) {
    return false;
  }

  const security = getPbxSecuritySettings(profile.transport, profile);
  if (getStringValue(data.tlsServerName).toLowerCase() !== (security.tlsServerName?.toLowerCase() ?? '') ||
    getStringValue(data.tlsCaFile) !== (security.tlsCaFile ?? '') ||
    getStringValue(data.tlsCertFile) !== (security.tlsCertFile ?? '') ||
    getStringValue(data.tlsKeyFile) !== (security.tlsKeyFile ?? '')) {
    return false;
  }

  const savedNat = getPbxNatSettings(data);
  const profileNat = getPbxNatSettings(profile);
  return savedNat.natBindIp === profileNat.natBindIp &&
    savedNat.natSipIp === profileNat.natSipIp &&
    savedNat.natSipPort === profileNat.natSipPort &&
    savedNat.natMediaIp === profileNat.natMediaIp &&
    savedNat.natSymmetricRtp === profileNat.natSymmetricRtp;
}
