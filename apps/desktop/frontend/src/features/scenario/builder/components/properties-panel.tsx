import {
  useFlowEditorActions,
  useFlowEditorNodes,
  useFlowEditorSelectedNodeId,
} from '../store/flow-editor-context';
import { SipInstanceProperties } from './properties/sip-instance-properties';
import { StartPoolProperties } from './properties/start-pool-properties';
import { CommandProperties } from './properties/command-properties';
import { FileQuestion } from 'lucide-react';
import { isPoolNodeType, isPhoneNodeType, isTrunkNodeType, type SipInstanceNode, type StartPoolNode, type CommandNode } from '../types/scenario';
import { nodeHasPropertiesPanel } from '../lib/command-number';

export function PropertiesPanel() {
  const selectedNodeId = useFlowEditorSelectedNodeId();
  const nodes = useFlowEditorNodes();
  const { updateNodeData } = useFlowEditorActions();

  const selectedNode = nodes.find((node) => node.id === selectedNodeId);

  // Empty state
  if (!selectedNode) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
        <FileQuestion className="w-12 h-12 mb-3 opacity-50" />
        <p className="text-sm text-center px-4">
          Select a node to edit properties
        </p>
      </div>
    );
  }

  const handleUpdate = (data: Partial<any>) => {
    updateNodeData(selectedNode.id, data);
  };

  return (
    <div className="space-y-4">
      {/* Properties Form */}
      {(isPhoneNodeType(selectedNode.type) || isTrunkNodeType(selectedNode.type)) && (
        <SipInstanceProperties
          node={selectedNode as SipInstanceNode}
          onUpdate={handleUpdate}
        />
      )}

      {isPoolNodeType(selectedNode.type) && (
        <StartPoolProperties
          node={selectedNode as StartPoolNode}
          onUpdate={handleUpdate}
        />
      )}

      {selectedNode.type === 'command' &&
        (nodeHasPropertiesPanel(selectedNode) ? (
          <CommandProperties
            node={selectedNode as CommandNode}
            onUpdate={handleUpdate}
          />
        ) : null)}
    </div>
  );
}
