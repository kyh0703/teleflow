import type { Node } from '@xyflow/react';
import { normalizeEventName } from './event-label';

export function defaultCallExpectations(nodes: readonly Node[]): string {
  let incoming = false;
  let outgoing = false;
  let answered = false;
  let released = false;
  let cancelled = false;
  for (const { type, data } of nodes) {
    if (data.disabled === true) continue;
    if (type === 'event' && typeof data.event === 'string' && normalizeEventName(data.event) === 'Incoming') incoming = true;
    if (type !== 'command') continue;
    if (data.command === 'MakeCall') outgoing = true;
    if (data.command === 'Answer') answered = true;
    if (data.command === 'Release') released = true;
    if (data.command === 'Cancel') cancelled = true;
  }
  if (incoming && answered && !outgoing) return 'CALL RX INVITE -> TX INVITE=200 -> RX ACK';
  return cancelled && !answered && !released ? 'CANCEL=200\nINVITE=487' : 'INVITE=200';
}
