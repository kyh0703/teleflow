import type { Edge, Node } from '@xyflow/react';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import type { PbxConnectionCopy } from '@/features/settings/pbx-connection-messages';
import type { AudioSourceCopy } from './audio-source-messages';
import type { PoolRoleCopy } from './pool-role-messages';
import type { SipHeaderCopy } from './sip-header-messages';
import { normalizeLocalEndpointNodes } from './local-endpoint';
import { snapshotPbxStartNode } from './pbx-snapshot';
import { normalizeRoleTemplates } from './role-template';
import { validateScenario } from './validation';

export function prepareScenario(
  flowData: string,
  pbxInstances: PbxInstanceSettings[],
  {
    pbxConnection,
    sipHeaders,
    audioSource,
    poolRole,
  }: { pbxConnection: PbxConnectionCopy; sipHeaders: SipHeaderCopy; audioSource: AudioSourceCopy; poolRole: PoolRoleCopy },
) {
  const parsed = JSON.parse(flowData || '{}') as { nodes?: Node[]; edges?: Edge[] };
  const edges = Array.isArray(parsed.edges) ? parsed.edges : [];
  const normalized = normalizeLocalEndpointNodes(Array.isArray(parsed.nodes) ? parsed.nodes : []);
  const nodes = normalizeRoleTemplates(normalized, edges).map((node) => snapshotPbxStartNode(node, pbxInstances, pbxConnection));
  const errors = validateScenario(nodes, edges, { pbxInstances, pbxConnection, sipHeaders, audioSource, poolRole });
  return { flow: { nodes, edges }, errors };
}
