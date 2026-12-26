import type { Node } from '@xyflow/react';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { isPhoneNodeType, isPhonePoolNodeType, isRoleTemplate, isWebSocketServer } from '../types/scenario';
import { nodeRegistration, pbxProfileFields, resolvePbxProfile } from './pbx-snapshot';

export function registersWithPbx({ type, data }: Pick<Node, 'type' | 'data'>): boolean {
  return (
    (isPhoneNodeType(type) || isPhonePoolNodeType(type)) &&
    data.register !== false &&
    !data.loopbackPeerId &&
    !isWebSocketServer(data) &&
    !isRoleTemplate(type, data)
  );
}

export function withRegisterAuth(node: Node, enabled: boolean, profiles: readonly PbxInstanceSettings[]): Node {
  const { data } = node;
  if (!registersWithPbx(node) || (data.registerAuth === true) === enabled) return node;
  if (!enabled) return { ...node, data: { ...data, registerAuth: false } };
  const profile = resolvePbxProfile(data, profiles);
  const { settings } = nodeRegistration(node, profile, profiles);
  return {
    ...node,
    data: {
      ...data,
      register: true,
      registerAuth: true,
      ...(profile && settings?.secondaryHost && pbxProfileFields(profile, settings)),
    },
  };
}
