import type { Node } from '@xyflow/react';
import { START_NODE_TITLE } from '../types/scenario';

export function getInstanceDisplayName(node: Node): string {
  const label = typeof node.data?.label === 'string' ? node.data.label.trim() : '';
  const dn = typeof node.data?.dn === 'string' ? node.data.dn.trim() : '';
  if (dn) return dn;
  return label || START_NODE_TITLE;
}
