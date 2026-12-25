import {
  DeviceRegistrations,
  StartScenario,
  RunScenarioTest,
  ListScenarioTestRuns,
  SaveScenarioTestReport,
  StopScenario,
  IsRunning,
} from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { LoadScenario } from '../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding';
import { formatRegisterProfileError, registerProfileErrorKey } from '@/features/register-profiles/api';
import { registerApprovalFor } from '@/features/register-profiles/approval';
import type { RegisterApproval, RegisterProfileErrorKey } from '@/features/register-profiles/types';
import { getPbxMonitorPreference } from '@/features/settings/hooks/use-pbx-monitoring';
import { getPbxRegistrationPreference, isDeviceActive, isPbxRegistrationRequired } from '@/features/settings/hooks/use-device-registrations';
import { getLinkedPbxProfileId } from '@/features/scenario/builder/lib/pbx-snapshot';
import { isStartSourceNodeType } from '@/features/scenario/builder/types/scenario';
import type { PbxConnectionCopy } from '@/features/settings/pbx-connection-messages';
import { describePbxCheck, probePbxConnection } from '@/features/settings/pbx-probe';
import { usePbxInstances, type PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';

function selectedPbxProfileIds(flowData: string, profiles: readonly PbxInstanceSettings[]): string[] {
  const flow: unknown = JSON.parse(flowData);
  if (flow === null || typeof flow !== 'object' || !('nodes' in flow) || !Array.isArray(flow.nodes)) return [];

  const ids = new Set<string>();
  for (const node of flow.nodes) {
    if (node === null || typeof node !== 'object' || !('type' in node) || typeof node.type !== 'string' ||
      !isStartSourceNodeType(node.type) || !('data' in node)) continue;
    const rawData = node.data;
    if (rawData === null || typeof rawData !== 'object' || Array.isArray(rawData)) continue;
    const data = rawData as Record<string, unknown>;
    const id = getLinkedPbxProfileId(data);
    if (id) ids.add(id);
    if (typeof data.additionalPbxId === 'string' && data.additionalPbxId.trim()) ids.add(data.additionalPbxId.trim());

    const profile = profiles.find(item => item.id === id);
    const policy = typeof data.registrationPolicy === 'string' ? data.registrationPolicy : profile?.registrationPolicy;
    if (policy && policy !== 'single' && profile?.secondaryId) ids.add(profile.secondaryId);
  }
  return [...ids];
}

async function verifySelectedPbxProfiles(
  flowData: string,
  profiles: readonly PbxInstanceSettings[],
  copy: PbxConnectionCopy,
) {
  const selectedIds = selectedPbxProfileIds(flowData, profiles);
  if (!selectedIds.length) return;

  const registrations = await DeviceRegistrations().catch(error => {
    const required = selectedIds.some(id =>
      getPbxRegistrationPreference(id) === true ||
      getPbxMonitorPreference(id) === true ||
      getPbxRegistrationPreference(id) === undefined && getPbxMonitorPreference(id) === undefined
    );
    if (required) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${copy.scenarioPbxStateUnavailable} ${reason}`);
    }
    return undefined;
  });
  if (!registrations) return;

  for (const id of selectedIds) {
    const status = registrations[id];
    const profile = profiles.find(item => item.id === id);
    if (isPbxRegistrationRequired(id, status) && status?.phase !== 'registered') {
      const label = profile?.name.trim() || profile?.host || id;
      throw new Error(`${copy.scenarioRegisterNotReady} ${label}${status?.error ? ` · ${status.error}` : ''}`);
    }

    const monitorPreference = getPbxMonitorPreference(id);
    if (!(monitorPreference ?? isDeviceActive(status))) continue;
    if (!profile) throw new Error(`${copy.scenarioMonitorFailed} ${id}: ${copy.pbxProfileMissing}`);

    const check = await probePbxConnection(profile);
    const result = describePbxCheck(copy, check);
    if (!result.ok) {
      const label = profile.name.trim() || profile.host;
      throw new Error(`${copy.scenarioMonitorFailed} ${label}: ${result.label}${result.hint ? ` · ${result.hint}` : ''}`);
    }
  }
}

function mappedRegisterProfileError(error: unknown, copy: Record<RegisterProfileErrorKey, string>) {
  const message = formatRegisterProfileError(error, copy);
  return error instanceof Error && error.message === message ? error : new Error(message, { cause: error });
}

/**
 * Hook providing typed wrappers around Wails EngineBinding calls
 */
export function useEngineApi() {
  const profiles = usePbxInstances();
  const { messages } = useI18n();
  const copy = messages.pbxConnection;
  const profileErrors = messages.registerProfiles.errors;
  const launch = async <T>(
    scenarioId: string,
    registerProfileId: string | undefined,
    start: (approval: RegisterApproval | null) => Promise<T>,
  ): Promise<T> => {
    const scenario = await LoadScenario(scenarioId);
    if (!scenario) throw new Error(copy.scenarioPbxStateUnavailable);
    await verifySelectedPbxProfiles(scenario.flow_data, profiles, copy);
    for (let retried = false; ; retried = true) {
      const approval = await registerApprovalFor({
        scenarioId,
        flowSha256: scenario.flow_sha256 ?? '',
        profileId: registerProfileId,
      });
      try {
        return await start(approval);
      } catch (error) {
        if (retried || registerProfileErrorKey(error) !== 'changed') throw error;
      }
    }
  };

  const startScenario = async (scenarioId: string, options?: { registerProfileId?: string }): Promise<void> => {
    try {
      await launch(scenarioId, options?.registerProfileId, (approval) => StartScenario(scenarioId, approval));
    } catch (error) {
      const mapped = mappedRegisterProfileError(error, profileErrors);
      console.error('Failed to start scenario:', mapped);
      throw mapped;
    }
  };

  const runScenarioTest = async (
    scenarioId: string,
    expectations: string[],
    gate: string,
    runId: string,
  ) => {
    try {
      return await launch(scenarioId, undefined, (approval) => RunScenarioTest(scenarioId, expectations, gate, runId, approval));
    } catch (error) {
      const mapped = mappedRegisterProfileError(error, profileErrors);
      console.error('Failed to run scenario test:', mapped);
      throw mapped;
    }
  };

  const stopScenario = async (): Promise<void> => {
    try {
      await StopScenario();
    } catch (error) {
      console.error('Failed to stop scenario:', error);
      throw error;
    }
  };

  const isRunning = async (): Promise<boolean> => {
    try {
      return await IsRunning();
    } catch (error) {
      console.error('Failed to check running status:', error);
      return false;
    }
  };

  return {
    startScenario,
    runScenarioTest,
    listScenarioTestRuns: ListScenarioTestRuns,
    saveScenarioTestReport: SaveScenarioTestReport,
    stopScenario,
    isRunning,
  };
}
