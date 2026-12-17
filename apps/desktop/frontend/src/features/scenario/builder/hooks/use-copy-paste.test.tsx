import { act, renderHook } from '@testing-library/react';
import type { Edge, Node } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCopyPaste } from './use-copy-paste';

const state = {
  selectedNodes: [] as Node[],
  edges: [] as Edge[],
};

const actions = {
  addElements: vi.fn(),
  removeSelectedElements: vi.fn(),
  setSelectedNode: vi.fn(),
};

let nextNodeIndex = 0;

vi.mock('@xyflow/react', () => ({
  MarkerType: {ArrowClosed:'arrowclosed'},
  useReactFlow: () => ({
    getEdges: () => state.edges,
  }),
}));

vi.mock('../store/flow-editor-context', () => ({
  useFlowEditorActions: () => actions,
}));

vi.mock('../lib/flow-ids', () => ({
  createFlowNodeID: () => `copy-${++nextNodeIndex}`,
  buildFlowEdgeID: (source: string, target: string) => `${source}->${target}`,
}));

vi.mock('./use-nodes', () => ({
  useNodes: () => ({
    getSelectedNodes: () => state.selectedNodes,
  }),
}));

describe('useCopyPaste', () => {
  beforeEach(() => {
    state.selectedNodes = [];
    state.edges = [];
    nextNodeIndex = 0;
    actions.addElements.mockReset();
    actions.removeSelectedElements.mockReset();
    actions.setSelectedNode.mockReset();
  });

  it('pastes one copied graph and rewires only internal edges', () => {
    state.selectedNodes = [
      {
        id: 'node-a',
        type: 'command',
        position: { x: 100, y: 120 },
        data: { command: 'MakeCall', nested: { value: '1000' } },
        selected: true,
      },
      {
        id: 'node-b',
        type: 'event',
        position: { x: 260, y: 120 },
        data: { event: 'ALERTED' },
        selected: true,
      },
    ];
    state.edges = [
      { id: 'edge-a-b', source: 'node-a', target: 'node-b', selected: true },
      { id: 'edge-external', source: 'node-a', target: 'external-node', selected: true },
    ];

    const { result } = renderHook(() => useCopyPaste());

    act(() => {
      result.current.copy();
      result.current.paste();
    });

    expect(actions.addElements).toHaveBeenCalledTimes(1);
    expect(actions.addElements).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          id: 'copy-1',
          selected: true,
          position: { x: 140, y: 160 },
          data: { command: 'MakeCall', nested: { value: '1000' } },
        }),
        expect.objectContaining({
          id: 'copy-2',
          selected: true,
          position: { x: 300, y: 160 },
          data: { event: 'ALERTED' },
        }),
      ],
      [
        expect.objectContaining({
          id: 'copy-1->copy-2',
          source: 'copy-1',
          target: 'copy-2',
          selected: true,
        }),
      ]
    );
  });

  it('drops React Flow transient layout state from pasted nodes', () => {
    state.selectedNodes = [
      {
        id: 'node-a',
        type: 'command',
        position: { x: 0, y: 0 },
        data: { command: 'MakeCall' },
        selected: true,
        dragging: true,
        resizing: true,
        width: 228,
        height: 88,
        measured: { width: 228, height: 88 },
      } as Node,
    ];

    const { result } = renderHook(() => useCopyPaste());

    act(() => {
      result.current.copy();
      result.current.paste();
    });

    const [[pastedNodes]] = actions.addElements.mock.calls as [[Node[], Edge[]]];
    expect(pastedNodes[0]).not.toHaveProperty('dragging');
    expect(pastedNodes[0]).not.toHaveProperty('resizing');
    expect(pastedNodes[0]).not.toHaveProperty('width');
    expect(pastedNodes[0]).not.toHaveProperty('height');
    expect(pastedNodes[0]).not.toHaveProperty('measured');
  });
});
