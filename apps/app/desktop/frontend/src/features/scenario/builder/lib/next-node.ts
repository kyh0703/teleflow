import type { Node, XYPosition } from '@xyflow/react';
import { getPoolRole, isStartSourceNodeType, type CommandNodeData, type EventNodeData } from '../types/scenario';
import { getCanonicalCommandName } from './command-number';
import { normalizeEventName } from './event-label';
import { getInstanceDisplayName } from './instance-key';
import type { Lane } from './lane-layout';

type NextComponent = `command-${CommandNodeData['command']}` | `event-${EventNodeData['event']}`;

export function sourceName(node: Node): string {
  if (isStartSourceNodeType(node.type)) return getInstanceDisplayName(node);
  if (node.type === 'event') return normalizeEventName(String(node.data.event));
  return getCanonicalCommandName(String(node.data.command));
}

const start = ['command-MakeCall', 'event-Incoming'] as const;
const activeCall = ['command-PlayAudio', 'command-SendDTMF', 'event-Timeout', 'event-ReInviteReceived', 'command-Release'] as const;

export function suggestNextComponents(node: Node): readonly NextComponent[] {
  const role = getPoolRole(node.type, node.data);
  if (role) return role === 'uas' ? ['event-Incoming'] : ['command-MakeCall'];
  if (isStartSourceNodeType(node.type)) return start;
  switch (sourceName(node)) {
    case 'Incoming': return ['command-Answer', 'command-Ringing', 'command-Reject', 'event-Disconnected'];
    case 'Ringing': return ['command-Answer', 'event-Timeout', 'command-Reject', 'event-Disconnected'];
    case 'MakeCall': return ['event-Connected', 'event-Alerted', 'event-Disconnected', 'command-Cancel'];
    case 'Alerted': return ['event-Connected', 'event-Disconnected', 'command-Cancel'];
    case 'PlayAudio': return node.data.playbackMode === 'until_bye' ? start : ['event-DtmfReceived', 'event-Timeout', 'command-Release'];
    case 'SendDTMF': return ['event-Timeout', 'event-Disconnected', 'command-Release'];
    case 'Hold': return ['event-Held', 'command-Retrieve', 'event-Timeout'];
    case 'Held': return ['command-Retrieve', 'event-Retrieved', 'command-Release'];
    case 'Retrieve': return ['event-Retrieved', 'command-Release'];
    case 'BlindTransfer':
    case 'MuteTransfer': return ['event-Transferred', 'event-Disconnected'];
    case 'Reject':
    case 'Release':
    case 'Cancel':
    case 'Disconnected':
    case 'Transferred':
    case 'UpdateWANIP': return start;
    case 'Timeout': return ['command-Release', 'command-Cancel', 'command-PlayAudio', 'command-SendDTMF'];
    default: return activeCall;
  }
}

export function nextNodeAnchor(source: Node, drop?: XYPosition, recoveryLanes?: readonly Lane[]): XYPosition {
  const right = source.position.x + (source.measured?.width ?? source.width ?? 184);
  const height = source.measured?.height ?? source.height ?? 92;
  const x = Math.max(right + 72, drop?.x ?? right);
  if (drop) return { x, y: drop.y };
  const center = source.position.y + height / 2;
  if (!recoveryLanes) return { x, y: center };

  const row = height + 48;
  const lane = recoveryLanes.find(item => item.nodeIds.includes(source.id));
  if (!lane) return { x, y: center + row };
  const { bounds } = lane;
  const bottom = bounds.y + bounds.height;
  let above = true;
  let below = true;
  for (const other of recoveryLanes) {
    if (other === lane || other.bounds.x >= Math.max(bounds.x + bounds.width, x + 184 + 24) ||
      other.bounds.x + other.bounds.width <= bounds.x) continue;
    const otherBottom = other.bounds.y + other.bounds.height;
    if (other.bounds.y < bottom + row && otherBottom > bottom) below = false;
    if (otherBottom > bounds.y - row && other.bounds.y < bounds.y) above = false;
  }
  return { x, y: !below && above ? bounds.y + 60 - 48 - height / 2 : bottom - 24 + 48 + height / 2 };
}
