import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Canvas } from './canvas';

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
  CanvasToolbar: () => <div data-testid="canvas-toolbar" />,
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
  useFlowEditorNodes: () => [],
  useFlowEditorEdges: () => [],
  useFlowEditorHorizontalLine: () => undefined,
  useFlowEditorVerticalLine: () => undefined,
  useFlowEditorCanUndo: () => false,
  useFlowEditorCanRedo: () => false,
  useFlowEditorActions: () => ({
    saveNow: vi.fn(),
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
  useExecutionActionLogs: () => [],
  useExecutionActiveScenarioId: () => null,
  useExecutionActions: () => ({
    addEdgeAnimation: vi.fn(),
    reset: vi.fn(),
  }),
  useExecutionStatus: () => 'idle',
}));

vi.mock('@/features/execution/hooks/use-engine-api', () => ({
  useEngineApi: () => ({
    startScenario: vi.fn(),
    stopScenario: vi.fn(),
  }),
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
});
