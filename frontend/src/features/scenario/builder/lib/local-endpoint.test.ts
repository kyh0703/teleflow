import { describe, expect, it } from 'vitest';

import { normalizeLocalEndpointNodes } from './local-endpoint';

describe('normalizeLocalEndpointNodes', () => {
  it('treats stored manual mode with no port as automatic', () => {
    const nodes = normalizeLocalEndpointNodes([
      {
        id: 'start-1',
        type: 'sipInstance',
        position: { x: 0, y: 0 },
        data: {
          useCustomLocalEndpoint: true,
          localIp: '',
          localPort: ' ',
        },
      },
    ] as any);

    expect(nodes[0].data).toMatchObject({
      useCustomLocalEndpoint: false,
      localIp: '',
      localPort: '',
    });
  });

  it('keeps manual mode when a local port is present', () => {
    const nodes = normalizeLocalEndpointNodes([
      {
        id: 'start-1',
        type: 'sipInstance',
        position: { x: 0, y: 0 },
        data: {
          useCustomLocalEndpoint: true,
          localPort: '8120',
        },
      },
    ] as any);

    expect(nodes[0].data).toMatchObject({
      useCustomLocalEndpoint: true,
      localPort: '8120',
    });
  });
});
