import { ReactFlowProvider } from '@xyflow/react';
import { useEffect } from 'react';
import { useExecutionActiveScenarioId, useExecutionStatus } from '@/features/execution/store/execution-store';
import { useI18n } from '@/lib/i18n/provider';
import { nodeMessages } from './nodes/node-messages';
import { toast } from 'sonner';
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '@/components/ui/resizable';
import { Canvas } from './canvas';
import { PropertiesPanel } from './properties-panel';
import { ScenarioTree } from '@/features/scenario/components/scenario-tree';
import { validateBackendContract } from '../lib/backend-contract';
import { nodeHasPropertiesPanel } from '../lib/command-number';
import { useWorkspaceLeftPanel } from '@/layouts/store/workspace-panel-store';
import {
  FLOW_WORKSPACE_SIDEBAR_MAX_WIDTH,
  FLOW_WORKSPACE_SIDEBAR_MIN_WIDTH,
  FLOW_WORKSPACE_SIDEBAR_WIDTH,
} from '@/layouts/flow-workspace-layout';
import {
  useFlowEditorLoadedScenarioId,
  useFlowEditorNodes,
  useFlowEditorSelectedNodeId,
} from '../store/flow-editor-context';

const PROPERTIES_PANEL_DEFAULT_SIZE = '22rem';
const PROPERTIES_PANEL_MIN_SIZE = '18rem';
const PROPERTIES_PANEL_MAX_SIZE = '30rem';

export function ScenarioBuilder() {
  const leftPanel = useWorkspaceLeftPanel();
  const hasLeftSidebar = leftPanel !== 'closed';
  const { locale } = useI18n();
  const selectedNodeId = useFlowEditorSelectedNodeId();
  const nodes = useFlowEditorNodes();
  const scenarioId = useFlowEditorLoadedScenarioId();
  const activeScenarioId = useExecutionActiveScenarioId();
  const running = useExecutionStatus() === 'running' && scenarioId !== null && scenarioId === activeScenarioId;
  const selectedNode = selectedNodeId && !running ? nodes.find(node => node.id === selectedNodeId) : undefined;

  useEffect(() => {
    if (!import.meta.env.DEV) {
      return;
    }

    let cancelled = false;

    validateBackendContract()
      .then((issues) => {
        if (cancelled || issues.length === 0) {
          return;
        }

        issues.forEach((issue) => console.error(issue));
        toast.error(`Backend contract mismatch detected (${issues.length})`);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        console.error('Failed to validate backend contract:', error);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <ReactFlowProvider>
      <div className="flex h-full min-h-0 w-full flex-col">
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <ResizablePanelGroup orientation="horizontal" className="flex-1">
            {hasLeftSidebar ? (
              <>
                <ResizablePanel
                  id="sidebar"
                  defaultSize={FLOW_WORKSPACE_SIDEBAR_WIDTH}
                  minSize={FLOW_WORKSPACE_SIDEBAR_MIN_WIDTH}
                  maxSize={FLOW_WORKSPACE_SIDEBAR_MAX_WIDTH}
                  collapsible
                  collapsedSize={0}
                >
                  <div className="h-full overflow-y-auto">
                    <ScenarioTree />
                  </div>
                </ResizablePanel>

                <ResizableHandle withHandle />
              </>
            ) : null}

            <ResizablePanel id="canvas">
              <div className="h-full min-h-0">
                <Canvas />
              </div>
            </ResizablePanel>

            {nodeHasPropertiesPanel(selectedNode) ? (
              <>
                <ResizableHandle withHandle aria-label={nodeMessages[locale].panel.resize} />

                <ResizablePanel
                  id="properties"
                  defaultSize={PROPERTIES_PANEL_DEFAULT_SIZE}
                  minSize={PROPERTIES_PANEL_MIN_SIZE}
                  maxSize={PROPERTIES_PANEL_MAX_SIZE}
                >
                  <PropertiesPanel node={selectedNode} />
                </ResizablePanel>
              </>
            ) : null}
          </ResizablePanelGroup>
        </div>
      </div>
    </ReactFlowProvider>
  );
}
