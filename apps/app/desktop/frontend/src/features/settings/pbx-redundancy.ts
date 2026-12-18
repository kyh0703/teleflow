import { shallow } from 'zustand/shallow';
import { pbxConnectionEn } from './pbx-connection-messages';
import {
  getPbxNatSettings, getPbxPort, getPbxSecuritySettings, getPbxWebSocketPath,
  isValidPbxAddress, parsePbxNatIp, REGISTRATION_POLICIES,
} from './pbx-profile';
import { createPbxSettingsSchema } from './pbx-settings-schema';
import type { PbxInstanceSettings } from './store/app-settings-store';

export interface PbxRedundancySettings {
  registrationPolicy?: PbxInstanceSettings['registrationPolicy'] | 'independent';
  secondaryHost?: string;
  secondaryPort?: number;
  secondaryRegisterIntervalSeconds?: number;
  manualFailback?: boolean;
}

type Profile = Pick<PbxInstanceSettings, 'host' | 'id'> & Partial<PbxInstanceSettings>;
type PairResult =
  | { settings: PbxRedundancySettings; issue?: never }
  | { settings?: never; issue: 'backupMissing' | 'backupInvalid' | 'backupNested' | 'backupDuplicate' | 'backupMismatch' | 'backupScope' };

const profileSchema = createPbxSettingsSchema();
const single: PairResult = Object.freeze({ settings: Object.freeze({}) });

export function isSingleRegistration(policy: unknown) {
  return policy === undefined || policy === 'single';
}

function registrationHost(address: string) {
  const host = address.toLowerCase().replace(/\.$/, '');
  return host === 'localhost' ? '127.0.0.1' : host;
}

function isLoopback(host: string) {
  return host === '::1' || /^127\.\d+\.\d+\.\d+$/.test(host);
}

function destinationIssue(host: string, port: number, backup: string, backupPort: number, bind?: string) {
  const a = registrationHost(host);
  const b = registrationHost(backup);
  if (a === b && port === backupPort) return 'backupDuplicate';
  if (isLoopback(a) !== isLoopback(b) || (bind && isLoopback(a) !== isLoopback(parsePbxNatIp(bind) ?? bind))) {
    return 'backupScope';
  }
}

export function resolveRedundancy(profile: Profile, profiles: readonly Profile[], localBindIp?: string): PairResult {
  const { registrationPolicy, secondaryId } = profile;
  if (registrationPolicy === 'single') return single;
  if (registrationPolicy === undefined) {
    return secondaryId !== undefined || profile.manualFailback ? { issue: 'backupInvalid' } : single;
  }
  if (!secondaryId || secondaryId === profile.id) return { issue: 'backupMissing' };
  let backup: Profile | undefined;
  for (const candidate of profiles) {
    if (candidate.id !== secondaryId) continue;
    if (backup) return { issue: 'backupInvalid' };
    backup = candidate;
  }
  if (!backup) return { issue: 'backupMissing' };
  if (!isSingleRegistration(backup.registrationPolicy) || backup.secondaryId !== undefined) return { issue: 'backupNested' };
  const primary = profileSchema.safeParse(profile);
  const secondary = profileSchema.safeParse(backup);
  if (!primary.success || !secondary.success) return { issue: 'backupInvalid' };

  const a = primary.data;
  const b = secondary.data;
  const secondaryPort = Number(getPbxPort(b.port, b.transport));
  const issue = destinationIssue(a.host, Number(getPbxPort(a.port, a.transport)), b.host, secondaryPort, localBindIp || a.natBindIp);
  if (issue) return { issue };
  if (a.transport !== b.transport || getPbxWebSocketPath(a.wsPath, a.transport) !== getPbxWebSocketPath(b.wsPath, b.transport) ||
    !shallow(getPbxSecuritySettings(a.transport, a), getPbxSecuritySettings(b.transport, b)) ||
    !shallow(getPbxNatSettings(a), getPbxNatSettings(b))) {
    return { issue: 'backupMismatch' };
  }
  return { settings: {
    registrationPolicy, secondaryHost: b.host, secondaryPort,
    secondaryRegisterIntervalSeconds: Number(b.registerInterval), manualFailback: a.manualFailback === true,
  } };
}

export function registrationTargets(profile: Profile, profiles: readonly Profile[], additionalId: string, bind?: string): PairResult {
  if (!additionalId) return { settings: { registrationPolicy: 'single' } };
  const result = resolveRedundancy({ ...profile, registrationPolicy: 'dual', secondaryId: additionalId, manualFailback: false }, profiles, bind);
  if (result.issue) return result;
  return { settings: { ...result.settings, registrationPolicy: 'independent' } };
}

export function savedRedundancy(data: Record<string, unknown>): PairResult {
  const { secondaryHost, secondaryPort, secondaryRegisterIntervalSeconds: expiry, manualFailback } = data;
  if (isSingleRegistration(data.registrationPolicy)) {
    return secondaryHost !== undefined || secondaryPort !== undefined || expiry !== undefined ||
      (manualFailback !== undefined && manualFailback !== false) ? { issue: 'backupInvalid' } : single;
  }
  const registrationPolicy = data.registrationPolicy === 'independent' ? 'independent' : REGISTRATION_POLICIES.find(policy => policy === data.registrationPolicy);
  if (registrationPolicy === 'independent' && manualFailback) return { issue: 'backupInvalid' };
  const { pbxHost, pbxPort, pbxTransport } = data;
  if (!registrationPolicy || typeof pbxHost !== 'string' || !isValidPbxAddress(pbxHost) ||
    typeof secondaryHost !== 'string' || !isValidPbxAddress(secondaryHost) ||
    typeof secondaryPort !== 'number' || !Number.isInteger(secondaryPort) || secondaryPort < 1 || secondaryPort > 65535 ||
    (expiry !== undefined && (typeof expiry !== 'number' || !Number.isInteger(expiry) || expiry < 1 || expiry > 4_294_967_295)) ||
    (manualFailback !== undefined && typeof manualFailback !== 'boolean') ||
    (pbxPort !== undefined && typeof pbxPort !== 'string') ||
    (pbxTransport !== undefined && typeof pbxTransport !== 'string')) {
    return { issue: 'backupInvalid' };
  }
  const port = getPbxPort(pbxPort, pbxTransport);
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) return { issue: 'backupInvalid' };
  const bindIp = (data.useCustomLocalEndpoint === true && data.localIp) || data.natBindIp;
  const issue = destinationIssue(pbxHost, Number(port), secondaryHost, secondaryPort, typeof bindIp === 'string' ? bindIp : undefined);
  if (issue) return { issue };
  return { settings: { registrationPolicy, secondaryHost, secondaryPort, secondaryRegisterIntervalSeconds: expiry, manualFailback } };
}

export function redundancySettings(profile: PbxInstanceSettings, profiles: readonly PbxInstanceSettings[]): PbxRedundancySettings {
  const result = resolveRedundancy(profile, profiles);
  if (result.issue) throw new Error(pbxConnectionEn[result.issue]);
  return result.settings;
}

export function pbxPairLabel(profile: Omit<PbxInstanceSettings, 'id'>, settings?: PbxRedundancySettings) {
  if (!settings?.secondaryHost) return '';
  const { host, port, transport, wsPath } = profile;
  const path = getPbxWebSocketPath(wsPath, transport) ?? '';
  const separator = settings.registrationPolicy === 'independent' ? '+' : '→';
  return `${transport} · ${host.trim()}:${getPbxPort(port, transport)}${path} ${separator} ${settings.secondaryHost}:${settings.secondaryPort}${path}`;
}
