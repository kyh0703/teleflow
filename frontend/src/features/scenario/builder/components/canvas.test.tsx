import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Canvas } from './canvas';

const state = {
  nodes: [] as any[],
  edges: [] as any[],
  executionStatus: 'idle',
  activeExecutionScenarioId: null as string | null,
  nodeStates: {} as Record<string, { nodeId: string; status: string; startedAt?: number; completedAt?: number }>,
  syncEdgeAnimations: vi.fn(),
  saveNow: vi.fn(),
  validateAndNotify: vi.fn(),
  startScenario: vi.fn(),
  stopScenario: vi.fn(),
  showExecutionLog: vi.fn(),
  resetExecution: vi.fn(),
  syncEngineRunningState: vi.fn(),
  saveStatus: 'saved' as 'saved' | 'modified' | 'saving',
};

vi.mock('@xyflow/react/dist/base.css', () => ({}));

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    children,
    nodesDraggable,
    nodesConnectable,
    connectOnClick,
    connectionLineStyle,
    connectionLineType,
    connectionLineComponent,
    defaultEdgeOptions,
  }: {
    children: React.ReactNode;
    nodesDraggable?: boolean;
    nodesConnectable?: boolean;
    connectOnClick?: boolean;
    connectionLineStyle?: { stroke?: string; strokeWidth?: number };
    connectionLineType?: string;
    connectionLineComponent?: unknown;
    defaultEdgeOptions?: { markerEnd?: { color?: string } };
  }) => (
    <div
      data-testid="react-flow"
      data-nodes-draggable={String(nodesDraggable)}
      data-nodes-connectable={String(nodesConnectable)}
      data-connect-on-click={String(connectOnClick)}
      data-connection-line-stroke={connectionLineStyle?.stroke}
      data-connection-line-stroke-width={String(connectionLineStyle?.strokeWidth)}
      data-connection-line-type={connectionLineType}
      data-has-connection-line-component={String(Boolean(connectionLineComponent))}
      data-default-marker-color={defaultEdgeOptions?.markerEnd?.color}
    >
      {children}
    </div>
  ),
  Background: () => <div />,
  Controls: ({ children }: { children?: React.ReactNode }) => <div data-testid="flow-controls">{children}</div>,
  ControlButton: ({
    children,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { children?: React.ReactNode }) => (
    <button data-testid="flow-control-button" {...props}>
      {children}
    </button>
  ),
  MiniMap: ({
    bgColor,
    maskColor,
    maskStrokeColor,
    nodeColor,
    nodeStrokeColor,
    nodeBorderRadius,
    pannable,
    zoomable,
  }: {
    bgColor?: string;
    maskColor?: string;
    maskStrokeColor?: string;
    nodeColor?: string | ((node: { type?: string }) => string);
    nodeStrokeColor?: string | ((node: { type?: string }) => string);
    nodeBorderRadius?: number;
    pannable?: boolean;
    zoomable?: boolean;
  }) => (
    <div
      data-testid="minimap"
      data-bg-color={bgColor}
      data-mask-color={maskColor}
      data-mask-stroke-color={maskStrokeColor}
      data-node-color-sip={typeof nodeColor === 'function' ? nodeColor({ type: 'sipInstance' }) : nodeColor}
      data-node-color-command={typeof nodeColor === 'function' ? nodeColor({ type: 'command' }) : nodeColor}
      data-node-color-event={typeof nodeColor === 'function' ? nodeColor({ type: 'event' }) : nodeColor}
      data-node-color-default={typeof nodeColor === 'function' ? nodeColor({}) : nodeColor}
      data-node-stroke-color-sip={
        typeof nodeStrokeColor === 'function' ? nodeStrokeColor({ type: 'sipInstance' }) : nodeStrokeColor
      }
      data-node-stroke-color-command={
        typeof nodeStrokeColor === 'function' ? nodeStrokeColor({ type: 'command' }) : nodeStrokeColor
      }
      data-node-stroke-color-event={
        typeof nodeStrokeColor === 'function' ? nodeStrokeColor({ type: 'event' }) : nodeStrokeColor
      }
      data-node-stroke-color-default={typeof nodeStrokeColor === 'function' ? nodeStrokeColor({}) : nodeStrokeColor}
      data-node-border-radius={String(nodeBorderRadius)}
      data-pannable={String(Boolean(pannable))}
      data-zoomable={String(Boolean(zoomable))}
    />
  ),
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
  BRANCH_EDGE_COLORS: {
    default: '#0071e3',
  },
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

vi.mock('@/features/scenario/store/scenario-store', () => ({
  useScenarioSaveStatus: () => state.saveStatus,
}));

vi.mock('@/layouts/store/workspace-panel-store', () => ({
  useWorkspacePanelActions: () => ({
    showExecutionLog: state.showExecutionLog,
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

vi.mock('../hooks/use-validation', () => ({
  useValidation: () => ({
    validateAndNotify: state.validateAndNotify,
  }),
}));

vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionActiveScenarioId: () => state.activeExecutionScenarioId,
  useExecutionNodeStates: () => state.nodeStates,
  useExecutionActions: () => ({
    syncEdgeAnimations: state.syncEdgeAnimations,
    reset: state.resetExecution,
    syncEngineRunningState: state.syncEngineRunningState,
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

const themeState = {
  resolvedTheme: 'light' as 'light' | 'dark',
};

vi.mock('next-themes', () => ({
  useTheme: () => ({
    resolvedTheme: themeState.resolvedTheme,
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
    state.activeExecutionScenarioId = null;
    state.nodeStates = {};
    state.syncEdgeAnimations.mockReset();
    state.saveNow.mockReset();
    state.saveNow.mockResolvedValue(undefined);
    state.validateAndNotify.mockReset();
    state.validateAndNotify.mockReturnValue(true);
    state.startScenario.mockReset();
    state.startScenario.mockResolvedValue(undefined);
    state.stopScenario.mockReset();
    state.stopScenario.mockResolvedValue(undefined);
    state.showExecutionLog.mockReset();
    state.resetExecution.mockReset();
    state.syncEngineRunningState.mockReset();
    state.saveStatus = 'saved';
    themeState.resolvedTheme = 'light';
  });

  it('keeps dragging and connecting enabled together', () => {
    render(<Canvas />);

    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-nodes-draggable', 'true');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-nodes-connectable', 'true');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-connect-on-click', 'false');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-connection-line-stroke', '#0071e3');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-connection-line-stroke-width', '1.5');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-connection-line-type', 'bezier');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-has-connection-line-component', 'false');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-default-marker-color', '#0071e3');
    expect(screen.getByTestId('canvas-toolbar')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save status: saved' })).toHaveAttribute('data-save-status', 'saved');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-bg-color', 'transparent');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-mask-color', 'rgba(255, 255, 255, 0.18)');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-color-sip', '#ffffff');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-color-command', '#ededf2');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-color-event', '#f5f5f7');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-color-default', '#d2d2d7');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-stroke-color-sip', '#d2d2d7');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-stroke-color-command', '#c7c7cc');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-stroke-color-event', '#d2d2d7');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-stroke-color-default', '#6e6e73');
    expect(screen.getByTestId('minimap')).not.toHaveAttribute('data-node-color-sip', '#dbeafe');
    expect(screen.getByTestId('minimap')).not.toHaveAttribute('data-node-color-command', '#ede9fe');
    expect(screen.getByTestId('minimap')).not.toHaveAttribute('data-node-color-event', '#dcfce7');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-border-radius', '12');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-pannable', 'true');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-zoomable', 'true');
  });

  it('shows modified save status in the bottom-left flow controls', () => {
    state.saveStatus = 'modified';

    render(<Canvas />);

    const saveStatusControl = screen.getByRole('button', { name: 'Save status: unsaved changes' });

    expect(saveStatusControl).toHaveAttribute('data-save-status', 'modified');
    expect(saveStatusControl).toHaveAttribute('title', 'Save status: unsaved changes');
    expect(screen.queryByRole('button', { name: 'Save scenario' })).not.toBeInTheDocument();
  });

  it('uses subdued minimap colors in dark mode', () => {
    themeState.resolvedTheme = 'dark';

    render(<Canvas />);

    expect(screen.getByTestId('minimap')).toHaveAttribute('data-bg-color', 'transparent');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-mask-color', 'rgba(0, 0, 0, 0.42)');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-mask-stroke-color', 'rgba(255, 255, 255, 0.22)');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-color-sip', '#3a3a3c');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-color-command', '#424245');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-color-event', '#303033');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-color-default', '#3a3a3c');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-stroke-color-sip', '#86868b');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-stroke-color-command', '#a1a1a6');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-stroke-color-event', '#6e6e73');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-node-stroke-color-default', '#86868b');
  });

  it('syncs a continuous edge animation while a connected node is running', () => {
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

    expect(state.syncEdgeAnimations).toHaveBeenCalledTimes(1);
    expect(state.syncEdgeAnimations).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'edge-1',
          edgeId: 'edge-1',
          method: 'progress',
          duration: 1200,
        }),
      ]),
    );
  });

  it('saves the current scenario before starting execution', async () => {
    state.nodes = [
      { id: 'sip-1', type: 'sipInstance', data: { dn: '100' } },
      { id: 'cmd-1', type: 'command', data: { command: 'Answer' } },
    ];
    state.edges = [{ id: 'edge-1', source: 'sip-1', target: 'cmd-1' }];

    render(<Canvas />);

    fireEvent.click(screen.getByTestId('canvas-toolbar-run'));

    await waitFor(() => {
      expect(state.saveNow).toHaveBeenCalledTimes(1);
      expect(state.saveNow).toHaveBeenCalledWith({ force: true });
      expect(state.showExecutionLog).toHaveBeenCalledTimes(1);
      expect(state.resetExecution).toHaveBeenCalledTimes(1);
      expect(state.startScenario).toHaveBeenCalledWith('scenario-1');
    });
  });

  it('does not start execution when saving the current scenario fails', async () => {
    state.nodes = [
      { id: 'sip-1', type: 'sipInstance', data: { dn: '100' } },
      { id: 'cmd-1', type: 'command', data: { command: 'Answer' } },
    ];
    state.edges = [{ id: 'edge-1', source: 'sip-1', target: 'cmd-1' }];
    state.saveNow.mockRejectedValue(new Error('save failed'));

    render(<Canvas />);

    fireEvent.click(screen.getByTestId('canvas-toolbar-run'));

    await waitFor(() => {
      expect(state.saveNow).toHaveBeenCalledTimes(1);
    });
    expect(state.showExecutionLog).not.toHaveBeenCalled();
    expect(state.resetExecution).not.toHaveBeenCalled();
    expect(state.startScenario).not.toHaveBeenCalled();
  });

  it('does not start execution when validation fails', async () => {
    state.validateAndNotify.mockReturnValue(false);

    render(<Canvas />);

    fireEvent.click(screen.getByTestId('canvas-toolbar-run'));

    await waitFor(() => {
      expect(state.validateAndNotify).toHaveBeenCalledTimes(1);
    });
    expect(state.saveNow).not.toHaveBeenCalled();
    expect(state.showExecutionLog).not.toHaveBeenCalled();
    expect(state.resetExecution).not.toHaveBeenCalled();
    expect(state.startScenario).not.toHaveBeenCalled();
  });

  it('starts execution without requiring a selected node', async () => {
    state.nodes = [
      { id: 'sip-1', type: 'sipInstance', data: { dn: '100' } },
      { id: 'cmd-1', type: 'command', data: { command: 'Answer' } },
    ];
    state.edges = [{ id: 'edge-1', source: 'sip-1', target: 'cmd-1' }];

    render(<Canvas />);

    fireEvent.click(screen.getByTestId('canvas-toolbar-run'));

    await waitFor(() => {
      expect(state.saveNow).toHaveBeenCalledTimes(1);
      expect(state.saveNow).toHaveBeenCalledWith({ force: true });
    });
    expect(state.showExecutionLog).toHaveBeenCalledTimes(1);
    expect(state.resetExecution).toHaveBeenCalledTimes(1);
    expect(state.startScenario).toHaveBeenCalledWith('scenario-1');
  });

  it('clears the running state immediately after stopping execution', async () => {
    state.executionStatus = 'running';
    state.activeExecutionScenarioId = 'scenario-1';

    render(<Canvas />);

    fireEvent.click(screen.getByTestId('canvas-toolbar-run'));

    await waitFor(() => {
      expect(state.stopScenario).toHaveBeenCalledTimes(1);
      expect(state.syncEngineRunningState).toHaveBeenCalledWith(false, null);
    });
    expect(state.showExecutionLog).not.toHaveBeenCalled();
  });
});
