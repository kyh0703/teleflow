import { useMemo } from 'react';
import type { NodeProps } from '@xyflow/react';
import { Network, Phone } from 'lucide-react';
import { useExecutionInstanceStates, useExecutionNodeStates } from '@/features/execution/store/execution-store';
import { getPbxPort, getPbxProfileLabel } from '@/features/settings/pbx-profile';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import { getSipInstanceExecutionState } from '../../lib/execution-progress';
import { resolveInstanceAssignments } from '../../lib/instance-assignment';
import { getPbxStartEndpoint, resolvePbxProfile } from '../../lib/pbx-snapshot';
import { useFlowEditorEdges, useFlowEditorLoadedScenarioId, useFlowEditorNodes } from '../../store/flow-editor-context';
import {
  DEFAULT_CODECS, isDefaultStartNodeLabel, isTrunkNodeType, isWebSocketServer, START_NODE_TITLE, TRUNK_NODE_TITLE,
  type SipInstanceNode as SipInstanceNodeType,
} from '../../types/scenario';
import { nodeMessages } from './node-messages';
import { NodeShell } from './node-shell';

const noAssignments = new Map<string, string>();

export function SipInstanceNode({ data, id, selected, type }: NodeProps<SipInstanceNodeType>) {
  const { locale, messages } = useI18n();
  const copy = nodeMessages[locale].sip;
  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const profiles = usePbxInstances();
  const isTrunk = isTrunkNodeType(type);
  const isServer = isWebSocketServer(data);
  const scenarioId = useFlowEditorLoadedScenarioId();
  const nodeStates = useExecutionNodeStates(isTrunk ? scenarioId : null);
  const instanceStates = useExecutionInstanceStates(isTrunk ? null : scenarioId);
  const assignments = useMemo(() => isTrunk ? resolveInstanceAssignments(nodes, edges).assignedInstanceIds : noAssignments, [isTrunk, nodes, edges]);
  const status = getSipInstanceExecutionState(id, !isTrunk, instanceStates, assignments, nodeStates);
  const registration = isServer ? messages.webSocketServer : copy;
  const statusLabel = !isTrunk && status
    ? status === 'running' ? registration.waiting : status === 'completed' ? registration.registered : registration.failed
    : undefined;
  const codecs = (data.codecs?.length ? data.codecs : DEFAULT_CODECS).join(', ');

  if (isServer) {
    const server = messages.webSocketServer;
    const endpoint = getPbxStartEndpoint(data, profiles);
    const media = data.wsWebRTC ? 'WebRTC' : 'RTP';
    return (
      <NodeShell
        nodeId={id} data={data} title={server.title} icon={<Network className="size-4" />} tone="sipInstance"
        selected={selected} status={status} statusLabel={statusLabel} showTargetHandle={false}
        summary={`${data.dn || '—'} ↔ ${data.wsPeerDn || '—'} · ${media}`}
        detail={endpoint ?? server.registrationWindow}
        description={`${server.myNumber}: ${data.dn || '—'} · ${server.peerNumber}: ${data.wsPeerDn || '—'}\n${endpoint ?? server.registrationWindow}\n${media} · ${data.wsWebRTC ? 'PCMU' : codecs}`}
      />
    );
  }

  const profile = resolvePbxProfile(data, profiles);
  const loopback = isTrunk && !profile && data.pbxHost === '127.0.0.1' &&
    nodes.some(node => node.id === data.loopbackPeerId || node.data.loopbackPeerId === id);
  const number = isTrunk ? data.ani : data.dn || (!isDefaultStartNodeLabel(data.label) && data.label);
  const endpoint = getPbxStartEndpoint(data, profiles) ?? (profile?.host ? `${profile.host}:${getPbxPort(profile.port, profile.transport)}` : '');
  const remote = profile ? getPbxProfileLabel(profile) : endpoint || copy.noSettings;
  const transport = profile?.transport?.toUpperCase();
  const detail = `${remote}${transport ? ` · ${transport}` : ''}${!isTrunk && data.registerAuth ? ` · ${copy.auth}` : ''}`;
  const Icon = isTrunk ? Network : Phone;

  return (
    <NodeShell
      nodeId={id} data={data} title={loopback && data.label ? data.label : isTrunk ? TRUNK_NODE_TITLE : START_NODE_TITLE}
      icon={<Icon className="size-4" />} tone="sipInstance" selected={selected} status={status} statusLabel={statusLabel}
      showTargetHandle={false}
      summary={loopback ? copy.loopback : `${isTrunk ? 'ANI' : 'DN'} ${number || copy.notSet}`}
      detail={loopback ? codecs : detail}
      description={loopback ? undefined : `${isTrunk ? copy.trunkPeer : copy.registrar}: ${endpoint || remote}\n${copy.codecs}: ${codecs}`}
    />
  );
}
