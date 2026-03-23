import { describe, expect, it } from 'vitest';

import {
  resolveInstanceAssignments,
  stripStoredSipInstanceIds,
} from './instance-assignment';

describe('stripStoredSipInstanceIds', () => {
  it('removes sipInstanceId from command and event node payloads', () => {
    const nodes = stripStoredSipInstanceIds([
      {
        id: 'inst-a',
        type: 'sipInstance',
        position: { x: 0, y: 0 },
        data: { label: 'A', dn: '100' },
      },
      {
        id: 'cmd-1',
        type: 'command',
        position: { x: 0, y: 0 },
        data: { command: 'Answer', sipInstanceId: 'inst-a', callId: 'call-1' },
      },
      {
        id: 'evt-1',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { event: 'INCOMING', sipInstanceId: 'inst-a', number: '100' },
      },
    ]);

    expect(nodes[0].data).toHaveProperty('dn', '100');
    expect(nodes[1].data).not.toHaveProperty('sipInstanceId');
    expect(nodes[2].data).not.toHaveProperty('sipInstanceId');
  });
});

describe('resolveInstanceAssignments', () => {
  it('propagates instance ownership through command and event chains', () => {
    const result = resolveInstanceAssignments(
      [
        {
          id: 'inst-a',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: 'A', dn: '100' },
        },
        {
          id: 'evt-1',
          type: 'event',
          position: { x: 0, y: 0 },
          data: { event: 'INCOMING', number: '100' },
        },
        {
          id: 'cmd-1',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'Answer' },
        },
      ],
      [
        { id: 'inst-a-evt-1', source: 'inst-a', target: 'evt-1' },
        { id: 'evt-1-cmd-1', source: 'evt-1', target: 'cmd-1' },
      ]
    );

    expect(result.assignedInstanceIds.get('evt-1')).toBe('inst-a');
    expect(result.assignedInstanceIds.get('cmd-1')).toBe('inst-a');
    expect(result.conflicts.size).toBe(0);
  });

  it('infers incoming event ownership from matching DN without stored sipInstanceId', () => {
    const result = resolveInstanceAssignments(
      [
        {
          id: 'inst-a',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: 'A', dn: '4300' },
        },
        {
          id: 'evt-1',
          type: 'event',
          position: { x: 0, y: 0 },
          data: { event: 'INCOMING', number: '4300' },
        },
      ],
      []
    );

    expect(result.assignedInstanceIds.get('evt-1')).toBe('inst-a');
  });

  it('reports conflicts when multiple sip instances merge into one chain', () => {
    const result = resolveInstanceAssignments(
      [
        {
          id: 'inst-a',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: 'A', dn: '100' },
        },
        {
          id: 'inst-b',
          type: 'sipInstance',
          position: { x: 0, y: 0 },
          data: { label: 'B', dn: '200' },
        },
        {
          id: 'cmd-a',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'Answer' },
        },
        {
          id: 'cmd-b',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'Release' },
        },
        {
          id: 'cmd-shared',
          type: 'command',
          position: { x: 0, y: 0 },
          data: { command: 'PlayAudio' },
        },
      ],
      [
        { id: 'inst-a-cmd-a', source: 'inst-a', target: 'cmd-a' },
        { id: 'inst-b-cmd-b', source: 'inst-b', target: 'cmd-b' },
        { id: 'cmd-a-shared', source: 'cmd-a', target: 'cmd-shared' },
        { id: 'cmd-b-shared', source: 'cmd-b', target: 'cmd-shared' },
      ]
    );

    expect(result.conflicts.get('cmd-shared')).toEqual(expect.arrayContaining(['inst-a', 'inst-b']));
  });
});
