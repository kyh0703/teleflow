import { Activity, CircleCheck, CircleDashed, CircleX, Info, LoaderCircle } from 'lucide-react';
import { SettingsLink } from './settings-link';
import { useId } from 'react';
import { Button } from '@/components/ui/button';
import type { PBXProbeResult } from '../../../../bindings/teleflow/internal/adapters/sip/diago/models';
import { CheckPbxConnection } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { getPbxPort, getPbxSecuritySettings, getPbxWebSocketPath, parsePbxNatIp } from '../pbx-profile';
import type { PbxConnectionCopy } from '../pbx-connection-messages';
import type { PbxSettingsModalValue } from './pbx-settings-modal';

export type PbxCheck = { status: 'checking' | 'failed' | 'invalid' } | PBXProbeResult;

export async function testPbxConnection(
  profile: PbxSettingsModalValue,
  update: (change: (current?: PbxCheck) => PbxCheck | undefined) => void,
) {
  const pending: PbxCheck = { status: 'checking' };
  update(() => pending);
  let outcome: PbxCheck;
  try {
    const { host, port, transport, natBindIp } = profile;
    const wsPath = getPbxWebSocketPath(profile.wsPath, transport);
    const { tlsServerName, tlsCaFile, tlsCertFile, tlsKeyFile } = getPbxSecuritySettings(transport, profile);
    outcome = await CheckPbxConnection({
      host: host.trim(), port: Number(getPbxPort(port, transport)), transport,
      ...(wsPath && { wsPath }),
      ...(tlsServerName && { tlsServerName }),
      ...(tlsCaFile && { tlsCaFile }),
      ...(tlsCertFile && { tlsCertFile }),
      ...(tlsKeyFile && { tlsKeyFile }),
      ...(natBindIp?.trim() && { natBindIp: parsePbxNatIp(natBindIp.trim()) }),
    });
  } catch {
    outcome = { status: 'failed' };
  }
  update((current) => current === pending ? outcome : current);
}

function describeCheck(copy: PbxConnectionCopy, check?: PbxCheck) {
  if (!check) return { label: copy.untested, icon: CircleDashed, color: 'text-muted-foreground' };
  if (check.status === 'checking') return { label: copy.checking, icon: LoaderCircle, color: 'text-[var(--accent-text)]' };
  if ('code' in check && check.status === 'responded') {
    const { code } = check;
    const hint = code === 401 || code === 407 ? copy.authentication
      : code === 404 ? copy.notFound
      : code === 405 || code === 501 ? copy.unsupported
      : code >= 500 && code < 600 ? copy.serverError
      : code >= 400 ? copy.refused
      : code >= 300 ? copy.redirected : undefined;
    return {
      label: `${copy.responded} · SIP ${code}`,
      hint,
      icon: hint ? Info : CircleCheck,
      color: hint ? 'text-[var(--flow-event-ink)]' : 'text-[var(--flow-success-text)]',
    };
  }
  const { status } = check;
  const failure = status === 'timeout' || status === 'dns' || status === 'tls' || status === 'network' || status === 'invalid' || status === 'license'
    ? status : 'failed';
  return { label: copy[failure], hint: copy[`${failure}Hint`], icon: CircleX, color: 'text-destructive' };
}

type PbxConnectionProps = {
  copy: PbxConnectionCopy;
  check?: PbxCheck;
  name?: string;
  disabled: boolean;
  onTest: () => void;
};

export function PbxConnection({ copy, check, name, disabled, onTest }: PbxConnectionProps) {
  const statusId = useId();
  const { label, hint, icon: Icon, color } = describeCheck(copy, check);
  const checking = check?.status === 'checking';
  return (
    <div role="group" aria-label={name ? `${copy.heading}: ${name}` : copy.heading}
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
      <div id={statusId} role="status" aria-atomic="true" className="min-w-0 flex-1 basis-32 space-y-1 text-xs leading-4">
        <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-semibold ${color}`}>
          <Icon aria-hidden="true" className={checking ? 'size-3.5 motion-safe:animate-spin' : 'size-3.5'} />
          <span>{label}</span>
          {check && 'elapsedMs' in check && check.status !== 'license' && check.status !== 'invalid' && (
            <span className="whitespace-nowrap font-normal tabular-nums text-muted-foreground">{check.elapsedMs} ms</span>
          )}
        </div>
        {hint && <p className="text-muted-foreground">{hint}</p>}
        {check?.status === 'license' && name && (
          <SettingsLink section="general" className="font-medium text-[var(--accent-text)] underline">{copy.manageLicense}</SettingsLink>
        )}
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="text-xs"
        aria-label={name ? `${copy.check}: ${name}` : undefined}
        aria-describedby={statusId}
        disabled={disabled || checking}
        onClick={onTest}
      >
        <Activity aria-hidden="true" />
        {copy.check}
      </Button>
    </div>
  );
}
