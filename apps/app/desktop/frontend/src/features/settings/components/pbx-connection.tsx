import { Activity, CircleCheck, CircleDashed, CircleX, Info, LoaderCircle } from 'lucide-react';
import { useId } from 'react';
import { Button } from '@/components/ui/button';
import type { PBXProbeResult } from '../../../../bindings/teleflow/internal/adapters/sip/diago/models';
import type { PbxConnectionCopy } from '../pbx-connection-messages';
import { describePbxCheck, probePbxConnection, type PbxCheck } from '../pbx-probe';
import type { PbxSettingsModalValue } from './pbx-settings-modal';

export type { PbxCheck } from '../pbx-probe';

export async function testPbxConnection(
  profile: PbxSettingsModalValue,
  update: (change: (current?: PbxCheck) => PbxCheck | undefined) => void,
) {
  const pending: PbxCheck = { status: 'checking' };
  update(() => pending);
  const outcome = await probePbxConnection(profile);
  update((current) => current === pending ? outcome : current);
}

function describeCheck(copy: PbxConnectionCopy, check?: PbxCheck) {
  if (!check) return { label: copy.untested, icon: CircleDashed, color: 'text-muted-foreground' };
  const { label, hint, ok } = describePbxCheck(copy, check);
  if (check.status === 'checking') return { label, icon: LoaderCircle, color: 'text-[var(--accent-text)]' };
  if ('code' in check && check.status === 'responded') {
    return {
      label,
      hint,
      icon: ok ? CircleCheck : Info,
      color: ok ? 'text-[var(--flow-success-text)]' : 'text-[var(--flow-event-ink)]',
    };
  }
  return { label, hint: hint ?? copy.failedHint, icon: CircleX, color: 'text-destructive' };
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
  const probeResult = check && 'elapsedMs' in check ? check as PBXProbeResult : undefined;
  return (
    <div role="group" aria-label={name ? `${copy.heading}: ${name}` : copy.heading}
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
      <div id={statusId} role="status" aria-atomic="true" className="min-w-0 flex-1 basis-32 space-y-1 text-xs leading-4">
        <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-semibold ${color}`}>
          <Icon aria-hidden="true" className={checking ? 'size-3.5 motion-safe:animate-spin' : 'size-3.5'} />
          <span>{label}</span>
          {probeResult && probeResult.status !== 'license' && probeResult.status !== 'invalid' && (
            <span className="whitespace-nowrap font-normal tabular-nums text-muted-foreground">{probeResult.elapsedMs} ms</span>
          )}
        </div>
        {hint && <p className="text-muted-foreground">{hint}</p>}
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
