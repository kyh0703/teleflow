import type { Node } from '@xyflow/react';
import { normalizeEventName } from './event-label';

export const DEFAULT_INLINE_EVENT_TIMEOUT_MS = 10000;

const EVENTS_WITH_DEFAULT_TIMEOUT = new Set(['Incoming', 'Timeout']);

export function applyEventTimeoutDefault<T extends Node>(node: T): T {
  if (node.type !== 'event') {
    return node;
  }

  const data = node.data as Record<string, unknown> | undefined;
  const eventName = typeof data?.event === 'string' ? data.event : '';
  if (!EVENTS_WITH_DEFAULT_TIMEOUT.has(normalizeEventName(eventName))) {
    return node;
  }

  if (typeof data?.timeout === 'number' && Number.isFinite(data.timeout)) {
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
