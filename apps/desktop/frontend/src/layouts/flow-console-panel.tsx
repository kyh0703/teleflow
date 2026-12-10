import { useLayoutEffect } from 'react';
import { usePanelRef } from 'react-resizable-panels';
import { ExecutionLog } from '@/features/execution/components/execution-log';
import { ExecutionTimeline } from '@/features/execution/components/execution-timeline';
import { useI18n } from '@/lib/i18n/provider';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';
import {
  useWorkspaceConsolePanelSize,
  useWorkspaceConsoleTab,
  useWorkspacePanelActions,
} from './store/workspace-panel-store';

export function FlowConsolePanel({ children, open = true }: { children: React.ReactNode; open?: boolean }) {
  const { messages } = useI18n();
  const copy = messages.flowConsole;
  const consolePanelSize = useWorkspaceConsolePanelSize();
  const consoleTab = useWorkspaceConsoleTab();
  const effectiveConsolePanelSize = Math.max(consolePanelSize, 33);
  const { setConsolePanelSize, setBottomTab } = useWorkspacePanelActions();
  const consoleRef = usePanelRef();
  const initialConsoleSize = open ? effectiveConsolePanelSize : 0;

  useLayoutEffect(() => {
    const panel = consoleRef.current;
    if (!panel) return;
    if (!open) panel.resize('0%');
    else if (panel.getSize().asPercentage <= 0) panel.resize(`${effectiveConsolePanelSize}%`);
  }, [consoleRef, effectiveConsolePanelSize, open]);

  return (
    <ResizablePanelGroup
      orientation="vertical"
      className="h-full min-h-0"
      defaultLayout={{
        'flow-content': 100 - initialConsoleSize,
        console: initialConsoleSize,
      }}
      onLayoutChanged={(layout) => {
        const consoleSize = layout.console;
        if (open && typeof consoleSize === 'number' && consoleSize > 0) {
          setConsolePanelSize(consoleSize);
        }
      }}
    >
      <ResizablePanel
        id="flow-content"
        minSize="10%"
      >
        <div className="h-full min-h-0">{children}</div>
      </ResizablePanel>

      <ResizableHandle withHandle disabled={!open} className={open ? undefined : 'hidden'} />

      <ResizablePanel
        id="console"
        panelRef={consoleRef}
        minSize={open ? '20%' : '0%'}
        maxSize="50%"
      >
        {open && (
        <div className="flex h-full min-h-0 flex-col border-t border-border bg-card/96 backdrop-blur-sm dark:bg-[#242426]">
          <div className="flex items-center gap-1 border-b border-border bg-[#f5f5f7] px-3 py-1.5 dark:bg-[#1d1d1f]">
            <button
              onClick={() => setBottomTab('log')}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${consoleTab === 'log'
                  ? 'bg-card text-foreground shadow-sm dark:bg-[#2a2a2d]'
                  : 'text-muted-foreground hover:bg-card hover:text-foreground dark:hover:bg-[#2a2a2d]'
                }`}
            >
              {copy.tabs.log}
            </button>
            <button
              onClick={() => setBottomTab('timeline')}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${consoleTab === 'timeline'
                  ? 'bg-card text-foreground shadow-sm dark:bg-[#2a2a2d]'
                  : 'text-muted-foreground hover:bg-card hover:text-foreground dark:hover:bg-[#2a2a2d]'
                }`}
            >
              {copy.tabs.timeline}
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {consoleTab === 'log' ? <ExecutionLog /> : <ExecutionTimeline />}
          </div>
        </div>
        )}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
