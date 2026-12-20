import { toast } from 'sonner';
import type { PBXProbeProfile, PBXProbeResult } from '../../../bindings/teleflow/internal/adapters/sip/diago/models';
import { CheckPbxConnection } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { getPbxPort, getPbxSecuritySettings, getPbxWebSocketPath, parsePbxNatIp } from './pbx-profile';
import type { PbxConnectionCopy } from './pbx-connection-messages';
import type { PbxInstanceSettings } from './store/app-settings-store';

export type PbxCheck = { status: 'checking' | 'failed' | 'invalid' } | PBXProbeResult;

export type PbxProbeTarget = Pick<PbxInstanceSettings, 'host' | 'port' | 'transport' | 'wsPath' | 'natBindIp'> &
  Partial<Pick<PbxInstanceSettings, 'tlsServerName' | 'tlsCaFile' | 'tlsCertFile' | 'tlsKeyFile'>>;

export function toPbxProbeProfile(profile: PbxProbeTarget): PBXProbeProfile {
  const { host, port, transport, natBindIp } = profile;
  const wsPath = getPbxWebSocketPath(profile.wsPath, transport);
  const { tlsServerName, tlsCaFile, tlsCertFile, tlsKeyFile } = getPbxSecuritySettings(transport, profile);
  return {
    host: host.trim(), port: Number(getPbxPort(port, transport)), transport,
    ...(wsPath && { wsPath }),
    ...(tlsServerName && { tlsServerName }),
    ...(tlsCaFile && { tlsCaFile }),
    ...(tlsCertFile && { tlsCertFile }),
    ...(tlsKeyFile && { tlsKeyFile }),
    ...(natBindIp?.trim() && { natBindIp: parsePbxNatIp(natBindIp.trim()) }),
  };
}

export async function probePbxConnection(profile: PbxProbeTarget): Promise<PbxCheck> {
  try {
    return await CheckPbxConnection(toPbxProbeProfile(profile));
  } catch {
    return { status: 'failed' };
  }
}

export function describePbxCheck(copy: PbxConnectionCopy, check: PbxCheck) {
  if (check.status === 'checking') return { label: copy.checking, hint: undefined, ok: true };
  if ('code' in check && check.status === 'responded') {
    const { code } = check;
    const hint = code === 401 || code === 407 ? copy.authentication
      : code === 404 ? copy.notFound
        : code === 405 || code === 501 ? copy.unsupported
          : code >= 500 && code < 600 ? copy.serverError
            : code >= 400 ? copy.refused
              : code >= 300 ? copy.redirected : undefined;
    return { label: `${copy.responded} · SIP ${code}`, hint, ok: !hint };
  }
  const status = check.status;
  const failure = status === 'timeout' || status === 'dns' || status === 'tls' || status === 'network' || status === 'invalid' || status === 'license'
    ? status : 'failed';
  return { label: copy[failure], hint: copy[`${failure}Hint`], ok: false };
}

export function showPbxCheckToast(copy: PbxConnectionCopy, check: PbxCheck, name?: string) {
  const { label, hint, ok } = describePbxCheck(copy, check);
  const elapsed = 'elapsedMs' in check && check.status !== 'checking' && check.status !== 'license' && check.status !== 'invalid'
    ? ` · ${check.elapsedMs} ms` : '';
  const title = name ? `${name} · ${label}${elapsed}` : `${label}${elapsed}`;
  if (ok) toast.success(title, hint ? { description: hint } : undefined);
  else toast.error(title, hint ? { description: hint } : undefined);
}
