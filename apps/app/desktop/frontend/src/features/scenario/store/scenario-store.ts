import { createStore } from '@/lib/store';
import { useCurrentFlowScenario } from '../hooks/use-current-flow-scenario';

interface ScenarioStoreState {
  dirtyByScenarioId: Record<string, boolean>;
  saveStatusByScenarioId: Record<string, ScenarioSaveStatus>;
}

export type ScenarioSaveStatus = 'saved' | 'modified' | 'saving';

interface ScenarioStoreActions {
  clearScenarioSession: (scenarioId: string | null | undefined) => void;
  resetScenarioSession: (scenarioId: string | null | undefined) => void;
  setDirty: (scenarioId: string | null | undefined, dirty: boolean) => void;
  setSaveStatus: (
    scenarioId: string | null | undefined,
    status: ScenarioSaveStatus
  ) => void;
}

type ScenarioStore = ScenarioStoreState & {
  actions: ScenarioStoreActions;
};

function getDirtyForScenario(
  state: ScenarioStoreState,
  scenarioId: string | null | undefined
) {
  if (!scenarioId) {
    return false;
  }

  return state.dirtyByScenarioId[scenarioId] ?? false;
}

function getSaveStatusForScenario(
  state: ScenarioStoreState,
  scenarioId: string | null | undefined
): ScenarioSaveStatus {
  if (!scenarioId) {
    return 'saved';
  }

  return state.saveStatusByScenarioId[scenarioId] ?? 'saved';
}

export const useScenarioStore = createStore<ScenarioStore>(
  (set) => ({
    dirtyByScenarioId: {},
    saveStatusByScenarioId: {},
    actions: {
      clearScenarioSession: (scenarioId) => {
        if (!scenarioId) {
          return;
        }

        set((state) => {
          delete state.dirtyByScenarioId[scenarioId];
          delete state.saveStatusByScenarioId[scenarioId];
        });
      },
      resetScenarioSession: (scenarioId) => {
        if (!scenarioId) {
          return;
        }

        set((state) => {
          state.dirtyByScenarioId[scenarioId] = false;
          state.saveStatusByScenarioId[scenarioId] = 'saved';
        });
      },
      setDirty: (scenarioId, dirty) => {
        if (!scenarioId) {
          return;
        }

        set((state) => {
          state.dirtyByScenarioId[scenarioId] = dirty;
          state.saveStatusByScenarioId[scenarioId] = dirty ? 'modified' : 'saved';
        });
      },
      setSaveStatus: (scenarioId, status) => {
        if (!scenarioId) {
          return;
        }

        set((state) => {
          state.saveStatusByScenarioId[scenarioId] = status;

          if (status === 'saved') {
            state.dirtyByScenarioId[scenarioId] = false;
          }

          if (status === 'modified') {
            state.dirtyByScenarioId[scenarioId] = true;
          }
        });
      },
    },
  }),
  {
    name: 'scenario-store',
  }
);

export const useScenarioIsDirty = () => {
  const { scenarioId } = useCurrentFlowScenario();

  return useScenarioStore((state) => getDirtyForScenario(state, scenarioId));
};

export const useScenarioSaveStatus = () => {
  const { scenarioId } = useCurrentFlowScenario();

  return useScenarioStore((state) => getSaveStatusForScenario(state, scenarioId));
};

export const useScenarioSaveStatusMap = () =>
  useScenarioStore((state) => state.saveStatusByScenarioId);

export const useScenarioActions = () =>
  useScenarioStore((state) => state.actions);
