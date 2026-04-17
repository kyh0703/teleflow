import { ExecutionLog } from '@/features/execution/components/execution-log';
import { ExecutionTimeline } from '@/features/execution/components/execution-timeline';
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

export function FlowConsolePanel({ children }: { children: React.ReactNode }) {
  const consolePanelSize = useWorkspaceConsolePanelSize();
  const consoleTab = useWorkspaceConsoleTab();
  const effectiveConsolePanelSize = Math.max(consolePanelSize, 33);
  const { setConsolePanelSize, setBottomTab } = useWorkspacePanelActions();

  return (
    <ResizablePanelGroup
      orientation="vertical"
      className="h-full min-h-0"
      defaultLayout={{
        'flow-content': 100 - effectiveConsolePanelSize,
        console: effectiveConsolePanelSize,
      }}
      onLayoutChanged={(layout) => {
        const consoleSize = layout.console;
        if (typeof consoleSize === 'number' && consoleSize > 0) {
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

      <ResizableHandle withHandle />

      <ResizablePanel
        id="console"
        minSize="20%"
        maxSize="50%"
      >
        <div className="flex h-full min-h-0 flex-col border-t border-border/80 bg-card/95 backdrop-blur-sm">
          <div className="flex items-center gap-1 border-b border-border/70 bg-muted/45 px-3 py-1.5">
            <button
              onClick={() => setBottomTab('log')}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${consoleTab === 'log'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-background/70 hover:text-foreground'
                }`}
            >
              Log
            </button>
            <button
              onClick={() => setBottomTab('timeline')}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${consoleTab === 'timeline'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-background/70 hover:text-foreground'
                }`}
            >
              Timeline
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {consoleTab === 'log' ? <ExecutionLog /> : <ExecutionTimeline />}
          </div>
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
