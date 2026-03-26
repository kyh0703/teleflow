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
  useFlowEditorNodes,
  useFlowEditorSelectedNodeId,
} from '../store/flow-editor-context';

export function ScenarioBuilder() {
  const leftPanel = useWorkspaceLeftPanel();
  const hasLeftSidebar = leftPanel !== 'closed';
  const selectedNodeId = useFlowEditorSelectedNodeId();
  const nodes = useFlowEditorNodes();
  const selectedNode = nodes.find((node) => node.id === selectedNodeId);
  const hasPropertiesSidebar = nodeHasPropertiesPanel(selectedNode);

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
          <ResizablePanelGroup
            orientation="horizontal"
            className="flex-1"
            defaultLayout={
              hasLeftSidebar && hasPropertiesSidebar
                ? { sidebar: 18, canvas: 60, properties: 22 }
                : hasLeftSidebar
                  ? { sidebar: 18, canvas: 82 }
                  : hasPropertiesSidebar
                    ? { canvas: 78, properties: 22 }
                    : { canvas: 100 }
            }
          >
            {hasLeftSidebar ? (
              <>
                <ResizablePanel
                  id="sidebar"
                  minSize="17%"
                  maxSize="30%"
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
                  minSize="15%"
                  maxSize="30%"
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
