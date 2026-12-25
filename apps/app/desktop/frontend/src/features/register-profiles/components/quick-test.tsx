import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SelectField, SelectOption } from '@/components/ui/select';
import { runRegisterCheck } from '@/features/desk/register-check';
import { useEngineApi } from '@/features/execution/hooks/use-engine-api';
import { useExecutionActions, useExecutionStatus } from '@/features/execution/store/execution-store';
import { useScenarioApi, type ScenarioListItem } from '@/features/scenario/hooks/use-scenario-api';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { PreflightDesk } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { formatRegisterProfileError } from '../api';
import { dnBlocks } from '../coverage';
import type { RegisterProfileDetail } from '../types';

export type QuickTestTarget = { pbxId: string; scenarioId: string };

const noScenarios: readonly ScenarioListItem[] = [];

export function QuickTest({
  profile,
  target,
  onTargetChange,
}: {
  profile: RegisterProfileDetail;
  target: QuickTestTarget;
  onTargetChange: (target: QuickTestTarget) => void;
}) {
  const { locale, messages } = useI18n();
  const copy = messages.registerProfiles;
  const pbxInstances = usePbxInstances();
  const { listScenarios } = useScenarioApi();
  const { startScenario } = useEngineApi();
  const { reset } = useExecutionActions();
  const running = useExecutionStatus() === 'running';
  const access = useQuery({ queryKey: ['desk-preflight'], queryFn: () => PreflightDesk() }, queryClient).data?.access;
  const scenarios = useQuery({ queryKey: ['scenarios'], queryFn: () => listScenarios() }, queryClient).data ?? noScenarios;
  const hasDnBlock = useMemo(() => dnBlocks(profile).length > 0, [profile]);
  const [pending, setPending] = useState(false);
  const [started, setStarted] = useState<Pick<ScenarioListItem, 'id' | 'name'>>();
  const [failure, setFailure] = useState<string>();
  const id = useId();
  const activeId = `${id}-active`;
  const reasonId = `${id}-reason`;

  const pbx = pbxInstances.find((item) => item.id === target.pbxId) ?? pbxInstances.at(0);
  const scenario = scenarios.find((item) => item.id === target.scenarioId);
  const active = running && !pending;
  const reason = !hasDnBlock
    ? copy.page.registerTestNeedsDn
    : access === 'production'
      ? copy.page.registerTestBlocked
      : pbx
        ? undefined
        : copy.page.registerTestNeedsPbx;

  async function perform(action: () => Promise<void>) {
    setPending(true);
    setFailure(undefined);
    setStarted(undefined);
    try {
      await action();
    } catch (error) {
      setFailure(formatRegisterProfileError(error, copy.errors));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-3">
      {active && (
        <p id={activeId} className="text-xs text-muted-foreground">
          {copy.page.runActive}
        </p>
      )}
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={`${id}-pbx`}>{copy.page.pbx}</Label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SelectField
            id={`${id}-pbx`}
            className="min-w-40 flex-1"
            size="sm"
            value={pbx?.id ?? ''}
            placeholder={copy.page.pbx}
            disabled={pending || !pbx}
            onValueChange={(pbxId) => onTargetChange({ ...target, pbxId })}
          >
            {pbxInstances.map((item) => (
              <SelectOption key={item.id} value={item.id}>
                {item.name || item.host}
              </SelectOption>
            ))}
          </SelectField>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-describedby={reason ? reasonId : active ? activeId : undefined}
            disabled={pending || active || !pbx || reason !== undefined}
            onClick={() => pbx && void perform(() => runRegisterCheck({ profile, pbx, locale }))}
          >
            {copy.page.registerTest}
          </Button>
        </div>
        {reason && (
          <p id={reasonId} className="text-xs text-muted-foreground">
            {reason}
          </p>
        )}
      </div>
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={`${id}-scenario`}>{copy.page.scenario}</Label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SelectField
            id={`${id}-scenario`}
            className="min-w-40 flex-1"
            size="sm"
            value={scenario?.id ?? ''}
            placeholder={copy.page.scenarioPlaceholder}
            disabled={pending}
            onValueChange={(scenarioId) => onTargetChange({ ...target, scenarioId })}
          >
            {scenarios.map((item) => (
              <SelectOption key={item.id} value={item.id}>
                {item.name}
              </SelectOption>
            ))}
          </SelectField>
          <Button
            type="button"
            size="sm"
            aria-describedby={active ? activeId : undefined}
            disabled={pending || active || !scenario}
            onClick={() =>
              scenario &&
              void perform(async () => {
                reset({ clearInspection: false });
                await startScenario(scenario.id, { registerProfileId: profile.id });
                setStarted(scenario);
              })
            }
          >
            <Play aria-hidden="true" />
            {copy.page.run}
          </Button>
          {started && (
            <Button asChild variant="link" size="sm">
              <Link to="/flow/$id" params={{ id: started.id }} search={{ name: started.name }}>
                {copy.page.openRun}
              </Link>
            </Button>
          )}
        </div>
      </div>
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
    </div>
  );
}
