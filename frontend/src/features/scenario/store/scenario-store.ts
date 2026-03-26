import { createStore } from '@/lib/store';

interface ScenarioStoreState {
  isDirty: boolean;
  saveStatus: 'saved' | 'modified' | 'saving';
}

interface ScenarioStoreActions {
  resetScenarioSession: () => void;
  setDirty: (dirty: boolean) => void;
  setSaveStatus: (status: 'saved' | 'modified' | 'saving') => void;
}

type ScenarioStore = ScenarioStoreState & {
  actions: ScenarioStoreActions;
};

export const useScenarioStore = createStore<ScenarioStore>(
  (set) => ({
    isDirty: false,
    saveStatus: 'saved',
    actions: {
      resetScenarioSession: () => {
        set((state) => {
          state.isDirty = false;
          state.saveStatus = 'saved';
        });
      },
      setDirty: (dirty) => {
        set((state) => {
          state.isDirty = dirty;
          state.saveStatus = dirty ? 'modified' : 'saved';
        });
      },
      setSaveStatus: (status) => {
        set((state) => {
          state.saveStatus = status;
        });
      },
    },
  }),
  {
    name: 'scenario-store',
  }
);

export const useScenarioIsDirty = () =>
  useScenarioStore((state) => state.isDirty);

export const useScenarioSaveStatus = () =>
  useScenarioStore((state) => state.saveStatus);

export const useScenarioActions = () =>
  useScenarioStore((state) => state.actions);
