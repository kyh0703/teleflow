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
  scenarioId: string,
  profiles: readonly PbxInstanceSettings[],
  copy: PbxConnectionCopy,
) {
  const scenario = await LoadScenario(scenarioId);
  if (!scenario) throw new Error(copy.scenarioPbxStateUnavailable);
  const selectedIds = selectedPbxProfileIds(scenario.flow_data, profiles);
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

/**
 * Hook providing typed wrappers around Wails EngineBinding calls
 */
export function useEngineApi() {
  const profiles = usePbxInstances();
  const { messages } = useI18n();
  const copy = messages.pbxConnection;
  const startScenario = async (scenarioId: string): Promise<void> => {
    try {
      await verifySelectedPbxProfiles(scenarioId, profiles, copy);
      await StartScenario(scenarioId);
    } catch (error) {
      console.error('Failed to start scenario:', error);
      throw error;
    }
  };

  const runScenarioTest = async (...args: Parameters<typeof RunScenarioTest>) => {
    try {
      await verifySelectedPbxProfiles(args[0], profiles, copy);
      return await RunScenarioTest(...args);
    } catch (error) {
      console.error('Failed to run scenario test:', error);
      throw error;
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
