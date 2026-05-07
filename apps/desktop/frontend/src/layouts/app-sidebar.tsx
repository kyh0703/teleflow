import { Component, FolderTree, Settings, SquareTerminal } from 'lucide-react';
import type { ComponentType } from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import appLogo from '@/assets/images/logo-universal.png';
import { useI18n } from '@/lib/i18n/provider';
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
        'mx-auto flex h-9 w-9 items-center justify-center rounded-lg border transition-[background-color,border-color,color,box-shadow,transform] duration-200 ease-out motion-safe:hover:-translate-y-0.5',
        isActive
          ? 'border-transparent bg-primary text-white shadow-[0_10px_24px_rgba(0,113,227,0.28)]'
          : 'border-transparent text-[#6e6e73] hover:border-black/10 hover:bg-[#e8e8ed] hover:text-[#1d1d1f] dark:text-white/58 dark:hover:border-white/10 dark:hover:bg-white/12 dark:hover:text-white'
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

export function AppSidebar() {
  const { messages } = useI18n();
  const copy = messages.appSidebar;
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
    to: '/flow' | '/settings/general' | '/settings/sip'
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
      toast.error(copy.navigateFailed.replace('{error}', String(error)));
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
    <aside className="flex w-14 shrink-0 flex-col border-r border-border bg-[#f5f5f7] px-2 py-3 text-[#1d1d1f] backdrop-blur-xl [backdrop-filter:saturate(180%)_blur(20px)] dark:border-sidebar-border dark:bg-black/80 dark:text-white">
      <div className="flex h-10 items-center justify-center">
        <button
          type="button"
          onClick={() => {
            void handleNavigate('/flow');
          }}
          title={copy.home}
          aria-label={copy.home}
          className="flex h-8 w-8 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 dark:focus-visible:ring-white/60"
        >
          <img
            src={appLogo}
            alt=""
            className="h-8 w-8 rounded-md object-contain"
            draggable={false}
          />
        </button>
      </div>
      <nav className="mt-1 flex flex-col gap-1.5">
        <AppActionButton
          label={copy.tree}
          icon={FolderTree}
          isActive={isScenarioPanelActive}
          onClick={() => {
            void handleFlowPanel('scenario');
          }}
        />
        <AppActionButton
          label={copy.components}
          icon={Component}
          isActive={isPalettePanelActive}
          onClick={() => {
            void handleFlowPanel('palette');
          }}
        />
      </nav>

      <div className="mt-auto flex flex-col items-center gap-1.5">
        <AppActionButton
          label={copy.console}
          icon={SquareTerminal}
          isActive={isConsoleOpen}
          onClick={toggleConsole}
        />
        <AppActionButton
          label={copy.settings}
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
