import { describe, expect, it } from 'vitest';

import {
  applyEventTimeoutDefault,
  applyEventTimeoutDefaults,
  DEFAULT_INLINE_EVENT_TIMEOUT_MS,
} from './event-defaults';

describe('event-defaults', () => {
  it('applies the inline default timeout to incoming events when missing', () => {
    const node = applyEventTimeoutDefault({
      id: 'evt-incoming',
      type: 'event',
      position: { x: 0, y: 0 },
      data: {
        event: 'INCOMING',
        label: 'Incoming',
      },
    } as any);

    expect(node.data.timeout).toBe(DEFAULT_INLINE_EVENT_TIMEOUT_MS);
  });

  it('applies the inline default timeout to timeout events when missing', () => {
    const nodes = applyEventTimeoutDefaults([
      {
        id: 'evt-timeout',
        type: 'event',
        position: { x: 0, y: 0 },
        data: {
          event: 'TIMEOUT',
          label: 'Timeout',
        },
      },
    ] as any);

    expect(nodes[0].data.timeout).toBe(DEFAULT_INLINE_EVENT_TIMEOUT_MS);
  });

  it('preserves explicit timeout values', () => {
    const node = applyEventTimeoutDefault({
      id: 'evt-incoming',
      type: 'event',
      position: { x: 0, y: 0 },
      data: {
        event: 'INCOMING',
        label: 'Incoming',
        timeout: 1200,
      },
    } as any);

    expect(node.data.timeout).toBe(1200);
  });

  it('does not change events without a default timeout contract', () => {
    const node = applyEventTimeoutDefault({
      id: 'evt-held',
      type: 'event',
      position: { x: 0, y: 0 },
      data: {
        event: 'HELD',
        label: 'Held',
      },
    } as any);

    expect(node.data.timeout).toBeUndefined();
  });
});
