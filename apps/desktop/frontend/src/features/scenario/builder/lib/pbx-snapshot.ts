import type { Node } from '@xyflow/react';
import { getPbxNatSettings, getPbxPort, getPbxSecuritySettings, normalizePbxPemPath, PBX_PEM_PATH_FIELDS } from '@/features/settings/pbx-profile';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { isStartSourceNodeType } from '../types/scenario';

function getStringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function getLinkedPbxProfileId(data: Record<string, unknown>): string {
  return getStringValue(data.pbxInstanceId) || getStringValue(data.serverId);
}

function resolvePbxProfile(
  data: Record<string, unknown>, profiles: readonly PbxInstanceSettings[], hasSnapshot: boolean
): PbxInstanceSettings | undefined {
  const id = getLinkedPbxProfileId(data);
  const linked = id ? profiles.find((profile) => profile.id === id) : undefined;
  if (linked) return linked.host.trim() ? linked : undefined;
  if (hasSnapshot) return undefined;

  let onlyProfile: PbxInstanceSettings | undefined;
  for (const profile of profiles) {
    if (!profile.host.trim()) continue;
    if (onlyProfile) return undefined;
    onlyProfile = profile;
  }
  return onlyProfile;
}

export function snapshotPbxStartNode(node: Node, profiles: readonly PbxInstanceSettings[]): Node {
  if (!isStartSourceNodeType(node.type)) return node;

  const data = { ...node.data };
  const host = getStringValue(data.pbxHost);
  const isTls = getStringValue(data.pbxTransport).toUpperCase() === 'TLS';
  const hasSnapshot = Boolean(
    host || isTls || data.srtp === true || data.natSymmetricRtp === true ||
    getStringValue(data.natBindIp) || getStringValue(data.natSipIp) || getStringValue(data.natMediaIp) ||
    getStringValue(data.natSipPort) || typeof data.natSipPort === 'number'
  );
  const profile = resolvePbxProfile(data, profiles, hasSnapshot);

  if (data.register === false) delete data.registerAuth;
  if (!data.registerAuth) {
    delete data.authId;
    delete data.authPassword;
  }

  if (profile) {
    data.pbxInstanceId = profile.id;
    data.serverId = profile.id;
    data.pbxHost = profile.host.trim();
    data.pbxPort = getPbxPort(profile.port, profile.transport);
    data.pbxTransport = profile.transport;
    data.registerIntervalSeconds = Number.parseInt(profile.registerInterval || '300', 10) || 300;
    Object.assign(data, getPbxSecuritySettings(profile.transport, profile));
  } else if (!hasSnapshot) {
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
    for (const field of PBX_PEM_PATH_FIELDS) {
      if (data[field] !== undefined) data[field] = normalizePbxPemPath(data[field]);
    }
    if (isTls && host) data.pbxPort = getPbxPort(getStringValue(data.pbxPort), 'TLS');
  }
  Object.assign(data, getPbxNatSettings(profile ?? data));

  return { ...node, data };
}

export function matchesPbxProfileSnapshot(data: Record<string, unknown>, profile: PbxInstanceSettings): boolean {
  const host = profile.host.trim().toLowerCase();
  const transport = getStringValue(data.pbxTransport).toUpperCase() || 'UDP';
  if (!host || getStringValue(data.pbxHost).toLowerCase() !== host || transport !== profile.transport ||
    getPbxPort(getStringValue(data.pbxPort), transport) !== getPbxPort(profile.port, profile.transport)) {
    return false;
  }

  const security = getPbxSecuritySettings(profile.transport, profile);
  if ((data.srtp ?? false) !== security.srtp ||
    getStringValue(data.tlsServerName).toLowerCase() !== (security.tlsServerName?.toLowerCase() ?? '') ||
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
