import { Component, FolderTree, Settings, SquareTerminal } from 'lucide-react';
import type { ComponentType } from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { usePersistFlowSession } from '@/features/scenario/hooks/use-persist-flow-session';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import {
  useWorkspaceConsoleOpen,
  useWorkspaceLastOpenedScenarioId,
  useWorkspaceLastOpenedScenarioName,
  useWorkspaceLeftPanel,
  useWorkspacePanelActions,
} from './store/workspace-panel-store';

function AppActionButton({
  label,
  icon: Icon,
  isActive,
  onClick,
}: {
  label: string;
  icon: ComponentType<{ className?: string }>;
  isActive: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        'mx-auto flex h-8 w-8 items-center justify-center rounded-lg transition-colors',
        isActive
          ? 'bg-primary text-primary-foreground shadow-sm'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground'
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

export function AppSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const persistFlowSession = usePersistFlowSession();
  const isConsoleOpen = useWorkspaceConsoleOpen();
  const leftPanel = useWorkspaceLeftPanel();
  const lastOpenedScenarioId = useWorkspaceLastOpenedScenarioId();
  const lastOpenedScenarioName = useWorkspaceLastOpenedScenarioName();
  const { isFlowRoot, isFlowScenarioRoute } = useCurrentFlowScenario();
  const { toggleConsole, toggleLeftPanel, setLeftPanel } = useWorkspacePanelActions();
  const isFlowWorkspace = isFlowRoot || isFlowScenarioRoute;

  const handleNavigate = async (
    to: '/flow' | '/settings/general' | '/settings/sip' | '/settings/media'
  ) => {
    if (location.pathname === to) {
      return;
    }

    const didPersist = await persistFlowSession();
    if (!didPersist) {
      return;
    }

    try {
      await navigate({ to });
    } catch (error) {
      toast.error(`Failed to navigate: ${String(error)}`);
    }
  };

  const handleFlowPanel = async (panel: 'scenario' | 'palette') => {
    if (isFlowScenarioRoute) {
      toggleLeftPanel(panel);
      return;
    }

    if (isFlowRoot) {
      setLeftPanel(panel);

      if (lastOpenedScenarioId) {
        await navigate({
          to: '/flow/$id',
          params: { id: lastOpenedScenarioId },
          search: { name: lastOpenedScenarioName ?? undefined },
        });
      }
      return;
    }

    const didPersist = await persistFlowSession();
    if (!didPersist) {
      return;
    }

    setLeftPanel(panel);

    if (lastOpenedScenarioId) {
      await navigate({
        to: '/flow/$id',
        params: { id: lastOpenedScenarioId },
        search: { name: lastOpenedScenarioName ?? undefined },
      });
      return;
    }

    await navigate({ to: '/flow' });
  };

  const isScenarioPanelActive = isFlowWorkspace && leftPanel === 'scenario';
  const isPalettePanelActive = isFlowWorkspace && leftPanel === 'palette';

  return (
    <aside className="flex w-12 shrink-0 flex-col border-r border-border bg-background px-1.5 py-2">
      <nav className="mt-1 flex flex-col gap-1">
        <AppActionButton
          label="Tree"
          icon={FolderTree}
          isActive={isScenarioPanelActive}
          onClick={() => {
            void handleFlowPanel('scenario');
          }}
        />
        <AppActionButton
          label="Components"
          icon={Component}
          isActive={isPalettePanelActive}
          onClick={() => {
            void handleFlowPanel('palette');
          }}
        />
      </nav>

      <div className="mt-auto flex flex-col items-center gap-1">
        <AppActionButton
          label="Console"
          icon={SquareTerminal}
          isActive={isConsoleOpen}
          onClick={toggleConsole}
        />
        <AppActionButton
          label="Settings"
          icon={Settings}
          isActive={location.pathname.startsWith('/settings')}
          onClick={() => {
            void handleNavigate('/settings/general');
          }}
        />
      </div>
    </aside>
  );
}
