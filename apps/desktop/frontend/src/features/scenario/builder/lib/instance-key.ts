import type { Node } from '@xyflow/react';
import {
  getPoolRole,
  isDefaultStartNodeLabel,
  isPhonePoolNodeType,
  isRoleTemplate,
  isTrunkNodeType,
  isTrunkPoolNodeType,
  START_NODE_TITLE,
  START_POOL_TITLE,
  TRUNK_NODE_TITLE,
  TRUNK_POOL_TITLE,
} from '../types/scenario';

const LEGACY_START_POOL_TITLES = new Set(['Start Pool', 'Number Pool', 'SIP POOL', START_POOL_TITLE]);

function isDefaultStartPoolLabel(label: string): boolean {
  return label === '' || LEGACY_START_POOL_TITLES.has(label);
}

export function getInstanceDisplayName(node: Node): string {
  const label = typeof node.data?.label === 'string' ? node.data.label.trim() : '';
  const dn = typeof node.data?.dn === 'string' ? node.data.dn.trim() : '';
  const startDn = typeof node.data?.startDn === 'string' ? node.data.startDn.trim() : '';
  const endDn = typeof node.data?.endDn === 'string' ? node.data.endDn.trim() : '';

  if (isTrunkPoolNodeType(node.type)) {
    return label && !isDefaultStartPoolLabel(label) ? label : TRUNK_POOL_TITLE;
  }

  if (isPhonePoolNodeType(node.type)) {
    const role = getPoolRole(node.type, node.data);
    if (role && isRoleTemplate(node.type, node.data)) {
      const name = role.toUpperCase();
      return isDefaultStartPoolLabel(label) || label.toUpperCase() === name ? name : `${name} · ${label}`;
    }
    if (role) return startDn && endDn ? `${role.toUpperCase()} ${startDn}-${endDn}` : role.toUpperCase();
    if (startDn && endDn) return `${START_POOL_TITLE} ${startDn}-${endDn}`;
    return label && !isDefaultStartPoolLabel(label) ? label : START_POOL_TITLE;
  }

  if (isTrunkNodeType(node.type)) {
    return label && !isDefaultStartNodeLabel(label) ? label : TRUNK_NODE_TITLE;
  }

  if (dn) return dn;
  return label && !isDefaultStartNodeLabel(label) ? label : START_NODE_TITLE;
}
