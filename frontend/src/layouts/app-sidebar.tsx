import { Component, FolderTree, Settings, SquareTerminal } from 'lucide-react';
import type { ComponentType } from 'react';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { usePersistFlowSession } from '@/features/scenario/hooks/use-persist-flow-session';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import { GetAppVersion } from '../../bindings/teleflow/internal/binding/updatebinding';
import {
  useWorkspaceConsoleOpen,
  useWorkspaceLastOpenedScenarioId,
  useWorkspaceLastOpenedScenarioName,
  useWorkspaceLeftPanel,
  useWorkspacePanelActions,
} from './store/workspace-panel-store';

const COPYRIGHT_LABEL = '© TeleFlow';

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
        'mx-auto flex h-9 w-9 items-center justify-center rounded-xl border transition-[background-color,border-color,color,box-shadow,transform] duration-200 ease-out motion-safe:hover:-translate-y-0.5',
        isActive
          ? 'border-primary/15 bg-primary text-primary-foreground shadow-[0_10px_24px_rgba(91,118,254,0.22)]'
          : 'border-transparent text-muted-foreground hover:border-border/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

export function AppSidebar() {
  const [appVersion, setAppVersion] = useState('');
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

  useEffect(() => {
    let cancelled = false;
    void GetAppVersion()
      .then((version) => {
        if (!cancelled) {
          setAppVersion(version);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAppVersion('');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
  const versionLabel = appVersion ? `v${appVersion}` : 'v-';

  return (
    <aside className="flex w-14 shrink-0 flex-col border-r border-sidebar-border bg-sidebar/95 px-2 py-3 backdrop-blur-sm">
      <nav className="mt-1 flex flex-col gap-1.5">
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

      <div className="mt-auto flex flex-col items-center gap-2">
        <div className="flex flex-col items-center gap-1.5">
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
        <div
          aria-label="Application status"
          title={`${versionLabel} · Copyright TeleFlow`}
          className="flex w-full flex-col items-center gap-0.5 border-t border-sidebar-border/60 pt-1 text-center text-[9px] font-light leading-3 text-muted-foreground/70"
        >
          <span className="max-w-full truncate">{versionLabel}</span>
          <span className="max-w-full truncate">{COPYRIGHT_LABEL}</span>
        </div>
      </div>
    </aside>
  );
}
