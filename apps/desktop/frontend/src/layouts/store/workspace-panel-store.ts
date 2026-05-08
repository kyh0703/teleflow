import { createPersistStore } from '@/lib/store';

type WorkspaceConsoleTab = 'log' | 'timeline';
export type WorkspaceLeftPanel = 'scenario' | 'palette' | 'closed';

interface WorkspacePanelStoreState {
  isConsoleOpen: boolean;
  consolePanelSize: number;
  consoleTab: WorkspaceConsoleTab;
  leftPanel: WorkspaceLeftPanel;
  lastOpenedScenarioId: string | null;
  lastOpenedScenarioName: string | null;
}

interface WorkspacePanelStoreActions {
  toggleConsole: () => void;
  setConsoleOpen: (open: boolean) => void;
  setConsolePanelSize: (size: number) => void;
  setBottomTab: (tab: WorkspaceConsoleTab) => void;
  showExecutionLog: () => void;
  showExecutionTimeline: () => void;
  toggleLeftPanel: (panel: Exclude<WorkspaceLeftPanel, 'closed'>) => void;
  setLeftPanel: (panel: WorkspaceLeftPanel) => void;
  resetForFlowRoot: () => void;
  setLastOpenedScenario: (id: string | null, name: string | null) => void;
}

type WorkspacePanelStore = WorkspacePanelStoreState & {
  actions: WorkspacePanelStoreActions;
};

export const useWorkspacePanelStore = createPersistStore<WorkspacePanelStore>(
  (set) => ({
    isConsoleOpen: false,
    consolePanelSize: 33,
    consoleTab: 'log',
    leftPanel: 'scenario',
    lastOpenedScenarioId: null,
    lastOpenedScenarioName: null,
    actions: {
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
      setBottomTab: (tab) => {
        set((state) => {
          state.consoleTab = tab;
        });
      },
      showExecutionLog: () => {
        set((state) => {
          state.isConsoleOpen = true;
          state.consoleTab = 'log';
        });
      },
      showExecutionTimeline: () => {
        set((state) => {
          state.isConsoleOpen = true;
          state.consoleTab = 'timeline';
        });
      },
      toggleLeftPanel: (panel) => {
        set((state) => {
          state.leftPanel = state.leftPanel === panel ? 'closed' : panel;
        });
      },
      setLeftPanel: (panel) => {
        set((state) => {
          state.leftPanel = panel;
        });
      },
      resetForFlowRoot: () => {
        set((state) => {
          state.isConsoleOpen = false;
          state.leftPanel = 'scenario';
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
    partialize: (state) => ({
      isConsoleOpen: state.isConsoleOpen,
      consolePanelSize: state.consolePanelSize,
      consoleTab: state.consoleTab,
      leftPanel: state.leftPanel,
      lastOpenedScenarioId: state.lastOpenedScenarioId,
      lastOpenedScenarioName: state.lastOpenedScenarioName,
    }),
  }
);

export const useWorkspaceConsoleOpen = () =>
  useWorkspacePanelStore((state) => state.isConsoleOpen);

export const useWorkspaceConsolePanelSize = () =>
  useWorkspacePanelStore((state) => state.consolePanelSize);

export const useWorkspaceConsoleTab = () =>
  useWorkspacePanelStore((state) => state.consoleTab);

export const useWorkspaceLeftPanel = () =>
  useWorkspacePanelStore((state) => state.leftPanel);

export const useWorkspaceLastOpenedScenarioId = () =>
  useWorkspacePanelStore((state) => state.lastOpenedScenarioId);

export const useWorkspaceLastOpenedScenarioName = () =>
  useWorkspacePanelStore((state) => state.lastOpenedScenarioName);

export const useWorkspacePanelActions = () =>
  useWorkspacePanelStore((state) => state.actions);
