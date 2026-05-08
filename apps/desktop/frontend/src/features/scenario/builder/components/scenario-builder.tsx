import { ReactFlowProvider } from '@xyflow/react';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '@/components/ui/resizable';
import { Canvas } from './canvas';
import { NodePalette } from './node-palette';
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
  useFlowEditorNodes,
  useFlowEditorSelectedNodeId,
} from '../store/flow-editor-context';
import { useExecutionActions } from '@/features/execution/store/execution-store';

const PROPERTIES_PANEL_DEFAULT_SIZE = '22%';
const PROPERTIES_PANEL_MIN_SIZE = '15%';
const PROPERTIES_PANEL_MAX_SIZE = '30%';

export function ScenarioBuilder() {
  const leftPanel = useWorkspaceLeftPanel();
  const hasLeftSidebar = leftPanel !== 'closed';
  const selectedNodeId = useFlowEditorSelectedNodeId();
  const nodes = useFlowEditorNodes();
  const selectedNode = nodes.find((node) => node.id === selectedNodeId);
  const hasPropertiesSidebar = nodeHasPropertiesPanel(selectedNode);
  const { startListening, stopListening } = useExecutionActions();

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

  useEffect(() => {
    startListening();
    return () => {
      stopListening();
    };
  }, [startListening, stopListening]);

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
                    {leftPanel === 'scenario' ? <ScenarioTree /> : null}
                    {leftPanel === 'palette' ? (
                      <div className="p-2">
                        <NodePalette />
                      </div>
                    ) : null}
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

            {hasPropertiesSidebar ? (
              <>
                <ResizableHandle withHandle />

                <ResizablePanel
                  id="properties"
                  defaultSize={PROPERTIES_PANEL_DEFAULT_SIZE}
                  minSize={PROPERTIES_PANEL_MIN_SIZE}
                  maxSize={PROPERTIES_PANEL_MAX_SIZE}
                  collapsible
                  collapsedSize={0}
                >
                  <div className="h-full overflow-y-auto p-3">
                    <PropertiesPanel />
                  </div>
                </ResizablePanel>
              </>
            ) : null}
          </ResizablePanelGroup>
        </div>
      </div>
    </ReactFlowProvider>
  );
}
