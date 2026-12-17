import { useMemo, type ReactNode } from 'react';
import type { Node } from '@xyflow/react';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { nodeMessages } from '../nodes/node-messages';
import { Separator } from '@/components/ui/separator';
import { useFlowEditorEdges, useFlowEditorNodes } from '../../store/flow-editor-context';
import { getAssignedInstanceNode } from '../../lib/instance-assignment';
import { getInstanceDisplayName } from '../../lib/instance-key';
import { PHONE_NODE_TITLE, START_SOURCE_TITLE, type CommandNode } from '../../types/scenario';

interface CommandAssignmentPropertiesProps {
  node: CommandNode;
  children?: (instance: Node | null) => ReactNode;
}

export function CommandAssignmentProperties({ node, children }: CommandAssignmentPropertiesProps) {
  const { locale } = useI18n();
  const copy = nodeMessages[locale].panel;
  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const assignedInstanceNode = useMemo(
    () => getAssignedInstanceNode(node.id, nodes, edges),
    [edges, node.id, nodes]
  );
  const source = node.data.command === 'UpdateWANIP' ? PHONE_NODE_TITLE : START_SOURCE_TITLE;

  return (
    <>
      <div className="space-y-2">
        <p className="text-sm font-medium">{formatMessage(copy.assigned, { source })}</p>
        <div className="rounded-md bg-muted px-3 py-2 text-sm wrap-anywhere text-muted-foreground">
          {assignedInstanceNode
            ? getInstanceDisplayName(assignedInstanceNode)
            : formatMessage(copy.connect, { source })}
        </div>
      </div>

      <Separator />
      {children?.(assignedInstanceNode)}
    </>
  );
}
