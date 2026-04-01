import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Canvas } from './canvas';

const state = {
  nodes: [] as any[],
  edges: [] as any[],
  executionStatus: 'idle',
  nodeStates: {} as Record<string, { nodeId: string; status: string; startedAt?: number; completedAt?: number }>,
  addEdgeAnimation: vi.fn(),
  saveNow: vi.fn(),
  startScenario: vi.fn(),
  stopScenario: vi.fn(),
  resetExecution: vi.fn(),
};

vi.mock('@xyflow/react/dist/base.css', () => ({}));

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    children,
    nodesDraggable,
    nodesConnectable,
    connectOnClick,
    connectionLineType,
    connectionLineComponent,
  }: {
    children: React.ReactNode;
    nodesDraggable?: boolean;
    nodesConnectable?: boolean;
    connectOnClick?: boolean;
    connectionLineType?: string;
    connectionLineComponent?: unknown;
  }) => (
    <div
      data-testid="react-flow"
      data-nodes-draggable={String(nodesDraggable)}
      data-nodes-connectable={String(nodesConnectable)}
      data-connect-on-click={String(connectOnClick)}
      data-connection-line-type={connectionLineType}
      data-has-connection-line-component={String(Boolean(connectionLineComponent))}
    >
      {children}
    </div>
  ),
  Background: () => <div />,
  Controls: () => <div />,
  MiniMap: () => <div />,
  BackgroundVariant: { Dots: 'dots' },
  ConnectionLineType: { Bezier: 'bezier' },
  MarkerType: { ArrowClosed: 'arrowclosed' },
  useReactFlow: () => ({
    screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
  }),
}));

vi.mock('./nodes', () => ({
  nodeTypes: {},
}));

vi.mock('../edges/branch-edge', () => ({
  edgeTypes: {},
}));

vi.mock('./canvas-toolbar', () => ({
  CanvasToolbar: ({
    onRunToggle,
  }: {
    onRunToggle: () => void;
  }) => (
    <div>
      <button data-testid="canvas-toolbar-run" onClick={onRunToggle}>
        Run
      </button>
      <div data-testid="canvas-toolbar" />
    </div>
  ),
}));

vi.mock('./helper-lines', () => ({
  HelperLines: () => <div />,
}));

vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({
    scenarioId: 'scenario-1',
    scenarioName: 'Scenario 1',
    isFlowRoot: false,
    isFlowScenarioRoute: true,
  }),
}));

vi.mock('../store/flow-editor-context', () => ({
  useFlowEditorNodes: () => state.nodes,
  useFlowEditorEdges: () => state.edges,
  useFlowEditorHorizontalLine: () => undefined,
  useFlowEditorVerticalLine: () => undefined,
  useFlowEditorCanUndo: () => false,
  useFlowEditorCanRedo: () => false,
  useFlowEditorActions: () => ({
    saveNow: state.saveNow,
    onNodesChange: vi.fn(),
    onEdgesChange: vi.fn(),
    onConnect: vi.fn(),
    addNode: vi.fn(),
    setSelectedNode: vi.fn(),
    setDirty: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  }),
}));

vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionActiveScenarioId: () => null,
  useExecutionNodeStates: () => state.nodeStates,
  useExecutionActions: () => ({
    addEdgeAnimation: state.addEdgeAnimation,
    reset: state.resetExecution,
    syncEngineRunningState: vi.fn(),
  }),
  useExecutionStatus: () => state.executionStatus,
}));

vi.mock('@/features/execution/hooks/use-engine-api', () => ({
  useEngineApi: () => ({
    startScenario: state.startScenario,
    stopScenario: state.stopScenario,
  }),
}));

vi.mock('@/features/execution/hooks/use-engine-running-sync', () => ({
  useEngineRunningSync: vi.fn(),
}));

vi.mock('../hooks/use-delete', () => ({
  useDelete: () => ({
    canDelete: false,
    deleteSelected: vi.fn(),
  }),
}));

vi.mock('../hooks/use-key-binding', () => ({
  useKeyBinding: vi.fn(),
}));

vi.mock('../hooks/use-select', () => ({
  useSelect: () => ({
    selectNode: vi.fn(),
  }),
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({
    resolvedTheme: 'light',
  }),
}));

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

describe('Canvas default interaction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.nodes = [];
    state.edges = [];
    state.executionStatus = 'idle';
    state.nodeStates = {};
    state.saveNow.mockReset();
    state.saveNow.mockResolvedValue(undefined);
    state.startScenario.mockReset();
    state.startScenario.mockResolvedValue(undefined);
    state.stopScenario.mockReset();
    state.stopScenario.mockResolvedValue(undefined);
    state.resetExecution.mockReset();
  });

  it('keeps dragging and connecting enabled together', () => {
    render(<Canvas />);

    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-nodes-draggable', 'true');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-nodes-connectable', 'true');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-connect-on-click', 'false');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-connection-line-type', 'bezier');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-has-connection-line-component', 'false');
    expect(screen.getByTestId('canvas-toolbar')).toBeInTheDocument();
  });

  it('queues an edge animation when a connected node starts running', () => {
    state.nodes = [
      { id: 'sip-1', type: 'sipInstance', data: { dn: '100' } },
      { id: 'cmd-1', type: 'command', data: { command: 'Answer' } },
    ];
    state.edges = [{ id: 'edge-1', source: 'sip-1', target: 'cmd-1' }];
    state.executionStatus = 'running';
    state.nodeStates = {
      'cmd-1': {
        nodeId: 'cmd-1',
        status: 'running',
        startedAt: 123,
      },
    };

    render(<Canvas />);

    expect(state.addEdgeAnimation).toHaveBeenCalledTimes(1);
    expect(state.addEdgeAnimation).toHaveBeenCalledWith(
      expect.objectContaining({
        edgeId: 'edge-1',
        method: 'progress',
        duration: 1000,
      }),
    );
  });

  it('saves the current scenario before starting execution', async () => {
    render(<Canvas />);

    fireEvent.click(screen.getByTestId('canvas-toolbar-run'));

    await waitFor(() => {
      expect(state.saveNow).toHaveBeenCalledTimes(1);
      expect(state.resetExecution).toHaveBeenCalledTimes(1);
      expect(state.startScenario).toHaveBeenCalledWith('scenario-1');
    });
  });

  it('does not start execution when saving the current scenario fails', async () => {
    state.saveNow.mockRejectedValue(new Error('save failed'));

    render(<Canvas />);

    fireEvent.click(screen.getByTestId('canvas-toolbar-run'));

    await waitFor(() => {
      expect(state.saveNow).toHaveBeenCalledTimes(1);
    });
    expect(state.resetExecution).not.toHaveBeenCalled();
    expect(state.startScenario).not.toHaveBeenCalled();
  });
});
