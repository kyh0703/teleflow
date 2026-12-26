import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SelectField, SelectOption } from '@/components/ui/select';
import { REGISTER_FAILURE_LIMIT, runRegisterCheck } from '@/features/desk/register-check';
import { RegistrationBoard } from '@/features/execution/components/registration-board';
import { useExecutionActions, useExecutionStatus, useRegistrations } from '@/features/execution/store/execution-store';
import { usePbxInstances, type PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { PreflightDesk } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { formatRegisterProfileError } from '../api';
import { dnBlocks } from '../coverage';
import type { RegisterProfileDetail } from '../types';

export function RegistrationTest({
  profile,
  pbxId,
  onPbxChange,
}: {
  profile: RegisterProfileDetail;
  pbxId: string;
  onPbxChange: (pbxId: string) => void;
}) {
  const { locale, messages } = useI18n();
  const copy = messages.registerProfiles;
  const pbxInstances = usePbxInstances();
  const { reset } = useExecutionActions();
  const running = useExecutionStatus() === 'running';
  const registrations = useRegistrations();
  const access = useQuery({ queryKey: ['desk-preflight'], queryFn: () => PreflightDesk() }, queryClient).data?.access;
  const total = useMemo(() => dnBlocks(profile).reduce((sum, { count }) => sum + count, 0), [profile]);
  const [pending, setPending] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [failure, setFailure] = useState<string>();
  const id = useId();
  const pbxFieldId = `${id}-pbx`;
  const reasonId = `${id}-reason`;

  const pbx = pbxInstances.find((item) => item.id === pbxId) ?? pbxInstances.at(0);
  const reason = !total
    ? copy.page.testNeedsDn
    : access === 'production'
      ? copy.page.testBlocked
      : !pbx
        ? copy.page.testNeedsPbx
        : running && !pending
          ? copy.page.runActive
          : undefined;

  let failed = 0;
  let untried = total;
  for (const instanceId in registrations) {
    const summary = registrations[instanceId];
    failed += summary.failed;
    untried -= summary.failed + summary.registered;
  }
  const explained = failed > 0 && untried <= 0;
  const stopped = failed >= REGISTER_FAILURE_LIMIT && untried > 0;

  async function start(target: PbxInstanceSettings) {
    reset({ clearInspection: false });
    setPending(true);
    setAttempted(true);
    setFailure(undefined);
    try {
      await runRegisterCheck({ profile, pbx: target, locale });
    } catch (error) {
      setFailure(formatRegisterProfileError(error, copy.errors));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Label htmlFor={pbxFieldId}>{copy.page.pbx}</Label>
        <SelectField
          id={pbxFieldId}
          className="min-w-40 flex-1"
          size="sm"
          value={pbx?.id ?? ''}
          disabled={pending || !pbx}
          onValueChange={onPbxChange}
        >
          {pbxInstances.map((item) => (
            <SelectOption key={item.id} value={item.id}>
              {item.name || item.host}
            </SelectOption>
          ))}
        </SelectField>
        <Button
          type="button"
          size="sm"
          aria-describedby={reason && reasonId}
          disabled={pending || reason !== undefined}
          onClick={() => pbx && void start(pbx)}
        >
          {copy.page.startTest}
        </Button>
      </div>
      {reason && (
        <p id={reasonId} className="text-xs text-muted-foreground">
          {reason}
        </p>
      )}
      {failure && !explained && (
        <p role="alert" className="text-sm text-destructive">
          {stopped ? formatMessage(copy.page.testStopped, { failed, count: untried }) : failure}
        </p>
      )}
      {attempted && <RegistrationBoard className="border-t pt-3" />}
    </div>
  );
}
