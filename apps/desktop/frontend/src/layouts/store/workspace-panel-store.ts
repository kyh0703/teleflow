import { createPersistStore } from '@/lib/store';

export type WorkspaceLeftPanel = 'scenario' | 'closed';

interface WorkspacePanelStoreState {
  navigationCollapsed: boolean | null;
  isConsoleOpen: boolean;
  consolePanelSize: number;
  sipFlow: { callId?: string } | null;
  leftPanel: WorkspaceLeftPanel;
  lastOpenedScenarioId: string | null;
  lastOpenedScenarioName: string | null;
  favoriteScenarioIds: string[];
}

interface WorkspacePanelStoreActions {
  setNavigationCollapsed: (collapsed: boolean) => void;
  toggleConsole: () => void;
  setConsoleOpen: (open: boolean) => void;
  setConsolePanelSize: (size: number) => void;
  showExecutionLog: () => void;
  showExecutionTimeline: (callId?: string) => void;
  closeSipFlow: () => void;
  toggleLeftPanel: (panel: Exclude<WorkspaceLeftPanel, 'closed'>) => void;
  resetForFlowRoot: () => void;
  setLastOpenedScenario: (id: string | null, name: string | null) => void;
  setScenarioFavorite: (id: string, favorite: boolean) => void;
}

type WorkspacePanelStore = WorkspacePanelStoreState & {
  actions: WorkspacePanelStoreActions;
};

export const useWorkspacePanelStore = createPersistStore<WorkspacePanelStore>(
  (set) => ({
    navigationCollapsed: null,
    isConsoleOpen: false,
    consolePanelSize: 33,
    sipFlow: null,
    leftPanel: 'closed',
    lastOpenedScenarioId: null,
    lastOpenedScenarioName: null,
    favoriteScenarioIds: [],
    actions: {
      setNavigationCollapsed: (collapsed) => set({ navigationCollapsed: collapsed }),
      toggleConsole: () => {
        set((state) => {
          state.isConsoleOpen = !state.isConsoleOpen;
        });
      },
      setConsoleOpen: (open) => {
        set((state) => {
          state.isConsoleOpen = open;
        });
      },
      setConsolePanelSize: (size) => {
        set((state) => {
          state.consolePanelSize = size;
        });
      },
      showExecutionLog: () => set({ isConsoleOpen: true, sipFlow: null }),
      showExecutionTimeline: (callId) => set({ sipFlow: { callId } }),
      closeSipFlow: () => set({ sipFlow: null }),
      toggleLeftPanel: (panel) => {
        set((state) => {
          state.leftPanel = state.leftPanel === panel ? 'closed' : panel;
        });
      },
      resetForFlowRoot: () => set({ isConsoleOpen: false }),
      setScenarioFavorite: (id, favorite) => {
        set((state) => {
          const index = state.favoriteScenarioIds.indexOf(id);
          if (favorite && index === -1) state.favoriteScenarioIds.push(id);
          if (!favorite && index !== -1) state.favoriteScenarioIds.splice(index, 1);
        });
      },
      setLastOpenedScenario: (id, name) => {
        set((state) => {
          state.lastOpenedScenarioId = id;
          state.lastOpenedScenarioName = name;
        });
      },
    },
  }),
  {
    name: 'workspace-layout-store',
    version: 3,
    migrate: (stored) => ({
      ...stored as Partial<WorkspacePanelStoreState>,
      isConsoleOpen: false,
      leftPanel: 'closed',
    }),
    partialize: (state) => ({
      navigationCollapsed: state.navigationCollapsed,
      consolePanelSize: state.consolePanelSize,
      leftPanel: state.leftPanel,
      lastOpenedScenarioId: state.lastOpenedScenarioId,
      lastOpenedScenarioName: state.lastOpenedScenarioName,
      favoriteScenarioIds: state.favoriteScenarioIds,
    }),
  }
);

export const useNavigationCollapsed = () =>
  useWorkspacePanelStore((state) => state.navigationCollapsed);

export const useWorkspaceConsoleOpen = () =>
  useWorkspacePanelStore((state) => state.isConsoleOpen);

export const useWorkspaceConsolePanelSize = () =>
  useWorkspacePanelStore((state) => state.consolePanelSize);

export const useWorkspaceSipFlow = () =>
  useWorkspacePanelStore((state) => state.sipFlow);

export const useWorkspaceLeftPanel = () =>
  useWorkspacePanelStore((state) => state.leftPanel);

export const useWorkspaceLastOpenedScenarioId = () =>
  useWorkspacePanelStore((state) => state.lastOpenedScenarioId);

export const useWorkspaceLastOpenedScenarioName = () =>
  useWorkspacePanelStore((state) => state.lastOpenedScenarioName);

export const useFavoriteScenarioIds = () =>
  useWorkspacePanelStore((state) => state.favoriteScenarioIds);

export const useWorkspacePanelActions = () =>
  useWorkspacePanelStore((state) => state.actions);
