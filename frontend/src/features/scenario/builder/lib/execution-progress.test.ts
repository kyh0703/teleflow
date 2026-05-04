import type { Edge } from '@xyflow/react';
import { describe, expect, it } from 'vitest';

import {
  getIncomingProgressEdge,
  getSipInstanceExecutionState,
} from './execution-progress';

describe('execution-progress', () => {
  it('selects the incoming edge from the most recently active source node', () => {
    const edgesByTarget = new Map<string, Edge[]>([
      [
        'cmd-3',
        [
          { id: 'edge-1', source: 'cmd-1', target: 'cmd-3' } as Edge,
          { id: 'edge-2', source: 'cmd-2', target: 'cmd-3' } as Edge,
        ],
      ],
    ]);

    const edge = getIncomingProgressEdge('cmd-3', edgesByTarget, {
      'cmd-1': {
        nodeId: 'cmd-1',
        status: 'completed',
        completedAt: 100,
      },
      'cmd-2': {
        nodeId: 'cmd-2',
        status: 'running',
        startedAt: 200,
      },
    });

    expect(edge?.id).toBe('edge-2');
  });

  it('uses register runtime state ahead of assigned chain state when register is enabled', () => {
    const assignedInstanceIds = new Map<string, string>([['cmd-1', 'sip-1']]);

    expect(
      getSipInstanceExecutionState(
        'sip-1',
        true,
        {
          'sip-1': {
            instanceId: 'sip-1',
            phase: 'register',
            status: 'completed',
          },
        },
        assignedInstanceIds,
        {
          'cmd-1': {
            nodeId: 'cmd-1',
            status: 'failed',
          },
        }
      )
    ).toBe('completed');
  });

  it('falls back to assigned chain failure when register is disabled', () => {
    const assignedInstanceIds = new Map<string, string>([['cmd-1', 'sip-1']]);

    expect(
      getSipInstanceExecutionState(
        'sip-1',
        false,
        {},
        assignedInstanceIds,
        {
          'cmd-1': {
            nodeId: 'cmd-1',
            status: 'failed',
          },
        }
      )
    ).toBe('failed');
  });
});
