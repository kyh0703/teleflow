import { useMemo } from 'react';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { useFlowEditorEdges, useFlowEditorNodes } from '../../store/flow-editor-context';
import { getAssignedInstanceNode } from '../../lib/instance-assignment';
import { getInstanceDisplayName } from '../../lib/instance-key';
import type { CommandNode } from '../../types/scenario';

interface CommandAssignmentPropertiesProps {
  node: CommandNode;
}

export function CommandAssignmentProperties({ node }: CommandAssignmentPropertiesProps) {
  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const assignedInstanceNode = useMemo(
    () => getAssignedInstanceNode(node.id, nodes, edges),
    [edges, node.id, nodes]
  );

  return (
    <>
      <div className="space-y-2">
        <Label>Assigned SIP Number</Label>
        <div className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
          {assignedInstanceNode
            ? getInstanceDisplayName(assignedInstanceNode)
            : 'Connect this node to a SIP Instance chain from the canvas.'}
        </div>
      </div>

      <Separator />
    </>
  );
}
