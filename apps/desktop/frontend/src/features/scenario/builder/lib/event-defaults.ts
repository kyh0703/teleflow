import type { Node } from '@xyflow/react';
import { normalizeEventName } from './event-label';

export const DEFAULT_INLINE_EVENT_TIMEOUT_MS = 10000;
export const MAX_REINVITE_TIMEOUT_MS = 86400000;

const EVENTS_WITH_DEFAULT_TIMEOUT: Record<string, true> = { Incoming: true, Timeout: true, ReInviteReceived: true };

export function applyEventTimeoutDefault<T extends Node>(node: T): T {
  if (node.type !== 'event') {
    return node;
  }

  const data = node.data as Record<string, unknown> | undefined;
  const eventName = typeof data?.event === 'string' ? data.event : '';
  if (!Object.hasOwn(EVENTS_WITH_DEFAULT_TIMEOUT, normalizeEventName(eventName))) {
    return node;
  }

  if (eventName === 'ReInviteReceived' ? data?.timeout !== undefined : typeof data?.timeout === 'number' && Number.isFinite(data.timeout)) {
    return node;
  }

  return {
    ...node,
    data: {
      ...data,
      timeout: DEFAULT_INLINE_EVENT_TIMEOUT_MS,
    },
  };
}

export function applyEventTimeoutDefaults<T extends Node>(nodes: T[]): T[] {
  return nodes.map(applyEventTimeoutDefault);
}
