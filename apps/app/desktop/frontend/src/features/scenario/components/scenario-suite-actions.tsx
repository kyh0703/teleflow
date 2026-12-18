import type { Node } from '@xyflow/react';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import { formatMessage } from '@/lib/i18n/messages';
import { getLinkedPbxProfileId, matchesPbxProfileSnapshot } from '../builder/lib/pbx-snapshot';
import { isStartSourceNodeType } from '../builder/types/scenario';
import { defaultCallExpectations } from '../builder/lib/call-expectations';
import { usePersistFlowSession } from '../hooks/use-persist-flow-session';
import { useScenarioApi, type ScenarioListItem } from '../hooks/use-scenario-api';
import { ScenarioTestSuiteDialog } from './scenario-test-suite-dialog';

interface ScenarioSuiteActionsProps {
  scenarios: readonly ScenarioListItem[];
  builtInChecks: ReadonlyMap<string, string> | null | undefined;
  loading: boolean;
  engineRunning: boolean;
  onFinished?: () => void;
}

export function ScenarioSuiteActions(props: ScenarioSuiteActionsProps) {
  const { messages } = useI18n();
  const { loadScenario } = useScenarioApi();
  const pbxInstances = usePbxInstances();
  const persistFlowSession = usePersistFlowSession();

  async function verifySuiteEndpoints(selected: readonly Pick<ScenarioListItem, 'id' | 'name'>[]) {
    const defaults = new Map<string, string>();
    for (const scenario of selected) {
      const saved = await loadScenario(scenario.id);
      const flow = JSON.parse(saved.flow_data) as { nodes?: Node[] };
      defaults.set(scenario.id, defaultCallExpectations(flow.nodes ?? []));
      for (const node of flow.nodes ?? []) {
        if (!isStartSourceNodeType(node.type)) continue;
        const data = node.data ?? {};
        const profileId = getLinkedPbxProfileId(data);
        if (!profileId) continue;
        const profile = pbxInstances.find(({ id }) => id === profileId);
        if (!profile || !matchesPbxProfileSnapshot(data, profile, pbxInstances)) {
          throw new Error(formatMessage(messages.scenarioTree.suite.stalePbx, { name: scenario.name }));
        }
      }
    }
    return defaults;
  }

  return <ScenarioTestSuiteDialog {...props} persistFlowSession={persistFlowSession} verifyStoredEndpoints={verifySuiteEndpoints} />;
}
