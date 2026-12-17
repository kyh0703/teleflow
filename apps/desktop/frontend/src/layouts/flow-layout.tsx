import { useEffect, type ReactNode } from 'react';
import { FlowEditorProvider } from '@/features/scenario/builder/store/flow-editor-context';
import { useScenarioIsDirty } from '@/features/scenario/store/scenario-store';
import { RunLogWorkspace } from '@/features/logs/components/run-log-workspace';
import { FlowConsolePanel } from './flow-console-panel';
import { useWorkspaceConsoleOpen, useWorkspacePanelActions } from './store/workspace-panel-store';
import { useLocation } from '@tanstack/react-router';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';

interface FlowLayoutProps {
  children: ReactNode;
}

export function FlowLayout({ children }: FlowLayoutProps) {
  const isDirty = useScenarioIsDirty();
  const isConsoleOpen = useWorkspaceConsoleOpen();
  const { isFlowScenarioRoute } = useCurrentFlowScenario();
  const { setConsoleOpen } = useWorkspacePanelActions();
  const { pathname } = useLocation();
  const allowConsole = isFlowScenarioRoute || pathname === '/flow/monitor';

  useEffect(() => () => setConsoleOpen(false), [pathname, setConsoleOpen]);

  useEffect(() => {
    if (!isDirty) {
      return;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isDirty]);

  return (
    <FlowEditorProvider>
      <RunLogWorkspace>
        <FlowConsolePanel open={allowConsole && isConsoleOpen}>{children}</FlowConsolePanel>
      </RunLogWorkspace>
    </FlowEditorProvider>
  );
}
