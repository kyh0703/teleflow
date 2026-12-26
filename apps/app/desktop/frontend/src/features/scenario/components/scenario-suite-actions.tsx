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

interface VerifiedSuiteScenario {
  expectations: string;
  flowSha256: string;
}

export function useVerifySuiteEndpoints() {
  const { loadScenario } = useScenarioApi();
  const pbxInstances = usePbxInstances();
  const { messages } = useI18n();

  return async function verifySuiteEndpoints(
    selected: readonly Pick<ScenarioListItem, 'id' | 'name'>[],
  ): Promise<ReadonlyMap<string, VerifiedSuiteScenario>> {
    const verified = new Map<string, VerifiedSuiteScenario>();
    for (const scenario of selected) {
      const saved = await loadScenario(scenario.id);
      const flow = JSON.parse(saved.flow_data) as { nodes?: Node[] };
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
      verified.set(scenario.id, {
        expectations: defaultCallExpectations(flow.nodes ?? []),
        flowSha256: saved.flow_sha256 ?? '',
      });
    }
    return verified;
  };
}

interface ScenarioSuiteActionsProps {
  scenarios: readonly ScenarioListItem[];
  builtInChecks: ReadonlyMap<string, string> | null | undefined;
  loading: boolean;
  engineRunning: boolean;
  onFinished?: () => void;
}

export function ScenarioSuiteActions(props: ScenarioSuiteActionsProps) {
  const persistFlowSession = usePersistFlowSession();
  const verifyStoredEndpoints = useVerifySuiteEndpoints();

  return <ScenarioTestSuiteDialog {...props} persistFlowSession={persistFlowSession} verifyStoredEndpoints={verifyStoredEndpoints} />;
}
