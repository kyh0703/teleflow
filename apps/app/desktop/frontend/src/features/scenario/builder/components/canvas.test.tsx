import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { Position, type Edge, type FinalConnectionState, type Node, type OnConnectEnd } from '@xyflow/react';
import type * as ReactRouter from '@tanstack/react-router';
import type * as WailsRuntime from '@wailsio/runtime';
import type * as DesktopApp from '../../../../../bindings/teleflow/apps/app/desktop/app';

import { Canvas } from './canvas';
import { createPoolStarter } from '../lib/pool-starter';
import { validateScenario } from '../lib/validation';
import { useExecutionStore } from '@/features/execution/store/execution-store';

const state = {
  nodes: [] as any[],
  edges: [] as any[],
  scenarioId: 'scenario-1',
  loadedScenarioId: 'scenario-1' as string | null,
  executionStatus: 'idle',
  activeExecutionScenarioId: null as string | null,
  nodeStates: {} as Record<string, { nodeId: string; status: string; startedAt?: number; completedAt?: number }>,
  syncEdgeAnimations: vi.fn(),
  addElements: vi.fn(),
  commitGraph: vi.fn(),
  onNodesChange: vi.fn(),
  connectionEnd: null as FinalConnectionState | null,
  saveNow: vi.fn(),
  navigate: vi.fn(),
  validateAndNotify: vi.fn(),
  startScenario: vi.fn(),
  listBuiltInChecks: vi.fn(),
  runScenarioTest: vi.fn(),
  stopScenario: vi.fn(),
  showExecutionTimeline: vi.fn(),
  resetExecution: vi.fn(),
  syncEngineRunningState: vi.fn(),
  onEvent: vi.fn(),
};

vi.mock('@wailsio/runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof WailsRuntime>();
  return { ...runtime, Events: { ...runtime.Events, On: (...args: unknown[]) => state.onEvent(...args) } };
});

vi.mock('../../../../../bindings/teleflow/apps/app/desktop/app', async (importOriginal) => ({
  ...await importOriginal<typeof DesktopApp>(),
  ListBuiltInChecks: () => state.listBuiltInChecks(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...await importOriginal<typeof ReactRouter>(),
  useRouter: () => ({ navigate: state.navigate }),
}));

vi.mock('@xyflow/react/dist/base.css', () => ({}));

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    children,
    nodesDraggable,
    nodesConnectable,
    onConnectEnd,
    onDrop,
    edges,
    onEdgeDoubleClick,
    connectOnClick,
    connectionLineStyle,
    connectionLineType,
    connectionLineComponent,
    defaultEdgeOptions,
  }: {
    children: React.ReactNode;
    nodesDraggable?: boolean;
    nodesConnectable?: boolean;
    onConnectEnd?: OnConnectEnd;
    onDrop?: React.DragEventHandler<HTMLDivElement>;
    edges: Edge[];
    onEdgeDoubleClick?: (event: React.MouseEvent, edge: Edge) => void;
    connectOnClick?: boolean;
    connectionLineStyle?: { stroke?: string; strokeWidth?: number };
    connectionLineType?: string;
    connectionLineComponent?: unknown;
    defaultEdgeOptions?: { markerEnd?: { color?: string } };
  }) => (
    <div
      data-testid="react-flow"
      className="react-flow__pane"
      onDrop={onDrop}
      onMouseUp={(event) => {
        if (state.connectionEnd) onConnectEnd?.(event.nativeEvent, state.connectionEnd);
      }}
      data-nodes-draggable={String(nodesDraggable)}
      data-nodes-connectable={String(nodesConnectable)}
      data-connect-on-click={String(connectOnClick)}
      data-connection-line-stroke={connectionLineStyle?.stroke}
      data-connection-line-stroke-width={String(connectionLineStyle?.strokeWidth)}
      data-connection-line-type={connectionLineType}
      data-has-connection-line-component={String(Boolean(connectionLineComponent))}
      data-default-marker-color={defaultEdgeOptions?.markerEnd?.color}
    >
      {edges.map(edge => edge.id && (
        <div key={edge.id} data-testid={edge.id} className="react-flow__edge" data-id={edge.id}
          onDoubleClick={event => onEdgeDoubleClick?.(event, edge)} />
      ))}
      {children}
    </div>
  ),
  Background: () => <div />,
  Position: { Right: 'right', Left: 'left' },
  NodeToolbar: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ViewportPortal: ({children}:{children: React.ReactNode}) => <>{children}</>,
  useStore: (select: (store: object) => unknown) => select({ transform:[0,0,1],width:1280,height:800,minZoom:0.1,maxZoom:2, nodesConnectable: true, connection: { inProgress: false } }),
  Controls: () => <div />,
  MiniMap: ({ pannable, zoomable }: { pannable: boolean; zoomable: boolean }) => (
    <div data-testid="minimap" data-pannable={pannable} data-zoomable={zoomable} />
  ),
  ConnectionLineType: { SmoothStep: 'smoothstep' },
  MarkerType: { ArrowClosed: 'arrowclosed' },
  useNodesInitialized: () => false,
  useReactFlow: () => ({
    screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
    getZoom: () => 1,
    setCenter: vi.fn(),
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

vi.mock('@/features/register-profiles/components/profile-chip', () => ({
  ProfileChip: ({ scenarioId }: { scenarioId?: string }) => <button type="button">REGISTER profile for {scenarioId}</button>,
}));

vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({
    scenarioId: state.scenarioId,
    scenarioName: 'Scenario 1',
    isFlowRoot: false,
    isFlowScenarioRoute: true,
  }),
}));

vi.mock('@/layouts/store/workspace-panel-store', () => ({
  useWorkspacePanelActions: () => ({
    showExecutionTimeline: state.showExecutionTimeline,
  }),
}));

vi.mock('../store/flow-editor-context', () => ({
  useFlowEditorLoadedScenarioId: () => state.loadedScenarioId,
  useFlowEditorNodes: () => state.nodes.map((node,index)=>({position:{x:index*256,y:0},...node})),
  useFlowEditorEdges: () => state.edges,
  useFlowEditorSelectedNodeId: () => state.nodes.find((node) => node.selected)?.id ?? null,
  useFlowEditorHorizontalLine: () => undefined,
  useFlowEditorVerticalLine: () => undefined,
  useFlowEditorCanUndo: () => false,
  useFlowEditorCanRedo: () => false,
  useFlowEditorActions: () => ({
    saveNow: state.saveNow,
    onNodesChange: state.onNodesChange,
    onEdgesChange: vi.fn(),
    commitGraph: state.commitGraph,
    onConnect: vi.fn(),
    addNode: vi.fn(),
    addElements: state.addElements,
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

vi.mock('@/features/execution/store/execution-store', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/features/execution/store/execution-store')>(),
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
    runScenarioTest: state.runScenarioTest,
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

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const actual = await vi.importActual<typeof import('@/lib/i18n/messages')>('@/lib/i18n/messages');

  return {
    useI18n: () => ({
      locale: 'en',
      setLocale: vi.fn(),
      messages: actual.getTranslations('en'),
    }),
  };
});

function connectionEnd(source: Node, target?: Node): FinalConnectionState {
  const internal = (node: Node) => ({
    ...node,
    measured: { width: 228, height: 90 },
    internals: { positionAbsolute: node.position, z: 0, userNode: node },
  });
  const point = target?.position ?? { x: 710, y: 340 };
  return {
    from: source.position,
    fromNode: internal(source),
    fromPosition: Position.Right,
    fromHandle: { nodeId: source.id, type: 'source', id: 'source', position: Position.Right, x: 228, y: 45, width: 12, height: 12 },
    to: point,
    pointer: point,
    toNode: target ? internal(target) : null,
    toHandle: target ? { nodeId: target.id, type: 'target', id: 'target', position: Position.Left, x: 0, y: 45, width: 12, height: 12 } : null,
    toPosition: target ? Position.Left : null,
    isValid: target ? true : null,
  };
}

describe('Canvas default interaction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useExecutionStore.getState().actions.reset();
    state.nodes = [];
    state.edges = [];
    state.connectionEnd = null;
    state.scenarioId = 'scenario-1';
    state.loadedScenarioId = 'scenario-1';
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
    state.listBuiltInChecks.mockReset().mockResolvedValue([]);
    state.stopScenario.mockReset();
    state.stopScenario.mockResolvedValue(undefined);
    state.showExecutionTimeline.mockReset();
    state.resetExecution.mockReset();
    state.syncEngineRunningState.mockReset();
  });

  it('keeps dragging and connecting enabled together', () => {
    state.nodes = [{ id: 'start', type: 'phone', data: { dn: '1001' } }];
    render(<Canvas />);

    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-nodes-draggable', 'true');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-nodes-connectable', 'true');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-connect-on-click', 'false');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-connection-line-stroke', '#0071e3');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-connection-line-stroke-width', '1.5');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-connection-line-type', 'smoothstep');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-has-connection-line-component', 'false');
    expect(screen.getByTestId('canvas-toolbar')).toBeInTheDocument();
    expect(screen.queryByTestId('minimap')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show minimap' }));
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-pannable', 'true');
    expect(screen.getByTestId('minimap')).toHaveAttribute('data-zoomable', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Hide minimap' }));
    expect(screen.queryByTestId('minimap')).not.toBeInTheDocument();
  });

  it.each([
    ['Phone', 'phone', true],
    ['Trunk', 'trunk', false],
  ])('starts an empty flow with a selected %s using its registration behavior', (label, type, register) => {
    render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(state.addElements).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ type, selected: true, data: expect.objectContaining({ register }) }),
    ], []);
  });

  it('adds an outbound starter and drops an independent inbound lane without linking the two', () => {
    const { rerender } = render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: /UAC/ }));
    const [caller, calls] = state.addElements.mock.calls[0] as [Node[], Edge[]];
    expect(caller[0]).toMatchObject({ type: 'phonePool', selected: true });
    expect(caller[1].data).toEqual({ command: 'MakeCall', label: 'MakeCall', timeout: expect.any(Number) });
    expect(caller.map(n => n.data.event ?? n.data.command).slice(1)).toEqual(['MakeCall', 'Connected', 'PlayAudio', 'Release']);
    state.nodes = caller;
    state.edges = calls;
    rerender(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'Add node' }));
    const payload = new Map<string, string>();
    const dataTransfer = {
      get types() { return [...payload.keys()]; },
      setData: (key: string, value: string) => payload.set(key, value),
      getData: (key: string) => payload.get(key),
    };
    fireEvent.dragStart(screen.getByRole('button', { name: /UAS/ }), { dataTransfer });
    fireEvent(screen.getByTestId('react-flow'), Object.assign(
      new MouseEvent('drop', { bubbles: true, clientX: 100, clientY: 340 }), { dataTransfer },
    ));
    const [receiver, incoming] = state.addElements.mock.calls[1] as [Node[], Edge[]];
    expect(receiver[0]).toMatchObject({ type: 'phonePool', selected: true, position: { x: 100, y: 340 } });
    expect(receiver.map(n => n.data.event ?? n.data.command).slice(1)).toEqual(['Incoming', 'Answer', 'PlayAudio']);
    expect(receiver.at(-1)?.data).toMatchObject({ playbackMode: 'until_bye', builtinAudio: expect.any(String), measureRtp: true });
    for (const [nodes, edges, poolRole] of [[caller, calls, 'uac'], [receiver, incoming, 'uas']] as const) {
      expect(nodes[0].data).toEqual({ template: true, poolRole, label: expect.any(String), color: expect.any(String) });
      expect(edges.map(({ source, target }) => [source, target])).toEqual(nodes.slice(1).map((n, i) => [nodes[i].id, n.id]));
      expect(nodes.slice(1).every(n => !n.selected && n.draggable !== false)).toBe(true);
    }
    expect(validateScenario([...caller, ...receiver], [...calls, ...incoming], { pbxInstances: [] })).toEqual([]);
  });

  it('makes room for a second role on a crowded drop without changing the existing lane', () => {
    const { nodes } = createPoolStarter('uac', { x: 0, y: 80 }, [], 'en');
    nodes[2].data.editorPinned = true;
    const peer = createPoolStarter('uas', { x: -300, y: 100 }, nodes, 'en');
    expect(peer.nodes[0].position.x).toBe(-300);
    expect(peer.nodes[0].position.y).toBeGreaterThan(80 + 92 + 84);
    expect(nodes.every(node => node.position.y === 80)).toBe(true);
    expect(peer.nodes.every(node => node.position.y === peer.nodes[0].position.y)).toBe(true);
  });

  it('spaces stacked cards when loaded, leaving manually positioned nodes and the pinned anchor where they were', () => {
    state.nodes = [
      { id: 'source', type: 'phone', data: { editorPinned: true }, position: { x: 70, y: 30 } },
      { id: 'dial', type: 'command', data: { command: 'MakeCall' }, position: { x: 70, y: 30 } },
      { id: 'end', type: 'command', data: { command: 'Release' }, position: { x: 850, y: 72 } },
    ];
    state.edges = [{ source: 'source', target: 'dial' }, { source: 'dial', target: 'end' }];
    const { rerender } = render(<Canvas />);
    expect(state.onNodesChange).toHaveBeenCalledExactlyOnceWith([
      { id: 'dial', type: 'position', position: { x: expect.any(Number), y: 30 } },
    ]);
    expect(state.onNodesChange.mock.calls[0][0][0].position.x).toBeGreaterThan(70 + 184);
    rerender(<Canvas />);
    expect(state.onNodesChange).toHaveBeenCalledOnce();
  });

  it.each(['palette drop', 'double click'])('inserts from a %s directly on a recovery edge as one undoable edit', gesture => {
    state.nodes = [
      { id: 'call', type: 'command', data: { command: 'MakeCall' } },
      { id: 'end', type: 'command', data: { command: 'Release' } },
    ];
    state.edges = [{ id: 'recover', source: 'call', target: 'end', sourceHandle: 'failure', data: { branchType: 'failure' } }];
    render(<Canvas />);
    const edge = screen.getByTestId('recover');
    if (gesture === 'palette drop') {
      fireEvent.drop(edge, { dataTransfer: { types: ['application/reactflow'], getData: () => 'event-Timeout' } });
    } else {
      fireEvent.doubleClick(edge, { clientX: 400, clientY: 160 });
      const picker = screen.getByRole('dialog', { name: 'Insert between steps' });
      expect(picker).toHaveTextContent(/MakeCall.*Release/);
      const search = within(picker).getByRole('searchbox');
      fireEvent.change(search, { target: { value: 'timeout' } });
      fireEvent.keyDown(search, { key: 'Enter' });
    }
    expect(state.commitGraph).toHaveBeenCalledOnce();
    const [nodes, edges, selected] = state.commitGraph.mock.calls[0] as [Node[], Edge[], string];
    expect(nodes.find(node => node.id === selected)).toMatchObject({ selected: true, data: { event: 'Timeout' } });
    expect(edges).toMatchObject([
      { source: 'call', target: selected, sourceHandle: 'failure' },
      { source: selected, target: 'end', data: { branchType: 'success' } },
    ]);
  });

  it('can add a recovery step below a connected success route without replacing it', () => {
    const source = { id: 'dial', type: 'command', data: { command: 'MakeCall' }, position: { x: 0, y: 0 }, selected: true };
    state.nodes = [source, { id: 'wait', type: 'event', data: { event: 'Connected' } }];
    state.edges = [{ id: 'out', source: 'dial', target: 'wait' }];
    render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'Add failure step' }));
    const picker = screen.getByRole('dialog', { name: 'Add failure step' });
    fireEvent.click(within(picker).getByRole('button', { name: 'Cancel' }));
    const [[step], [edge]] = state.addElements.mock.calls[0] as [Node[], Edge[]];
    expect(step.position.y).toBeGreaterThan(92);
    expect(edge).toMatchObject({ source: 'dial', target: step.id, sourceHandle: 'failure', data: { branchType: 'failure' } });
  });

  it('keeps the custom Phone Pool empty and available alongside the role starters', () => {
    render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'Add node' }));
    fireEvent.click(screen.getByRole('button', { name: /Custom/ }));
    const [nodes, edges] = state.addElements.mock.calls[0] as [Node[], Edge[]];
    expect(nodes).toMatchObject([{ type: 'phonePool', selected: true }]);
    expect(nodes[0].data).not.toHaveProperty('poolRole');
    expect(nodes[0].data).not.toHaveProperty('startPaused');
    expect(edges).toEqual([]);
  });

  it.each([
    ['Run', 'uac'],
    ['SIP tests', 'uas'],
  ] as const)('opens the performance desk from %s only after the %s template is saved', async (button, role) => {
    const { nodes, edges } = createPoolStarter(role, undefined, [], 'en');
    state.nodes = nodes;
    state.edges = edges;
    const { promise, resolve: finishSave } = Promise.withResolvers<void>();
    state.saveNow.mockReturnValueOnce(promise);
    render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(state.saveNow).toHaveBeenCalledExactlyOnceWith({ force: true });
    expect(state.navigate).not.toHaveBeenCalled();
    await act(async () => { finishSave(); });
    await waitFor(() => expect(state.navigate).toHaveBeenCalledExactlyOnceWith({
      to: '/flow/soak', search: { scenarioId: 'scenario-1' },
    }));
    expect(state.startScenario).not.toHaveBeenCalled();
    expect(state.runScenarioTest).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Start schedule' })).toBeNull();
  });

  it('keeps the template in the editor if saving before SIP tests fails', async () => {
    const { nodes, edges } = createPoolStarter('uac', undefined, [], 'en');
    state.nodes = nodes;
    state.edges = edges;
    state.saveNow.mockRejectedValueOnce(new Error('disk full'));
    render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('disk full')));
    expect(state.navigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add node' })).toBeEnabled();
  });

  it('can run an inbound-only trial without scheduling or setting an outbound load', async () => {
    state.nodes = [
      { id: 'receiver', type: 'phonePool', data: { poolRole: 'uas', register: true, startDn: '5000', endDn: '5010' } },
      { id: 'in', type: 'event', data: { event: 'Incoming' } },
      { id: 'answer', type: 'command', data: { command: 'Answer' } },
      { id: 'bye', type: 'event', data: { event: 'Disconnected', waitForPeerHangup: true } },
    ];
    state.edges = [
      { source: 'receiver', target: 'in' }, { source: 'in', target: 'answer' }, { source: 'answer', target: 'bye' },
    ];
    render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run test' })).toBeEnabled());
    expect(screen.queryByRole('region', { name: 'Load profile' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start schedule' })).toBeNull();
  });

  it('does not offer a blank-flow start while switching scenarios or editing an existing flow', () => {
    state.loadedScenarioId = 'previous';
    const { rerender } = render(<Canvas />);
    expect(screen.queryByRole('button', { name: 'Phone' })).not.toBeInTheDocument();
    state.loadedScenarioId = state.scenarioId;
    state.nodes = [{ id: 'start', type: 'trunk', data: { register: false } }];
    rerender(<Canvas />);
    expect(screen.queryByRole('button', { name: 'Phone' })).not.toBeInTheDocument();
  });

  it('opens components on demand, dismisses with Escape and restores keyboard focus', () => {
    render(<Canvas />);

    const toggle = screen.getByRole('button', { name: 'Add node' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('searchbox')).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
    expect(screen.getByRole('button', { name: 'SIP tests' })).toBeEnabled();
  });

  it('adds a selected timeout with its SIP defaults and closes the picker', () => {
    render(<Canvas />);

    fireEvent.click(screen.getByRole('button', { name: 'Add node' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Events' }));
    fireEvent.click(screen.getByRole('button', { name: 'Timeout' }));

    expect(state.addElements).toHaveBeenCalledTimes(1);
    const [[inserted]] = state.addElements.mock.calls[0];
    expect(inserted).toMatchObject({ selected: true, type: 'event', data: { event: 'Timeout', timeout: 10000 } });
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('links an incoming call to the selected phone with a single edit and the usual event timeout', () => {
    state.nodes = [{
      id: 'phone', type: 'phone', selected: true, position: { x: 30, y: 60 },
      measured: { width: 270, height: 120 }, data: { dn: '1001' },
    }];
    render(<Canvas />);

    fireEvent.click(screen.getByRole('button', { name: 'Add next component' }));
    const picker = screen.getByRole('dialog', { name: 'Add next component' });
    expect(within(picker).getByRole('button', { name: 'MakeCall' })).toHaveFocus();
    fireEvent.click(within(picker).getByRole('button', { name: 'Incoming' }));

    expect(state.addElements).toHaveBeenCalledTimes(1);
    const [[node], edges] = state.addElements.mock.calls[0];
    expect(node).toMatchObject({ selected: true, type: 'event', data: { event: 'Incoming', timeout: 10000 } });
    expect(node.position.x).toBeGreaterThan(300);
    expect(edges).toEqual([expect.objectContaining({
      source: 'phone', target: node.id, id: `phone-${node.id}`, sourceHandle: 'source', targetHandle: 'target',
      type: 'branch', data: { branchType: 'success' },
    })]);
    expect(picker).not.toBeInTheDocument();
  });

  it('offers answers on an empty-pane drop, without proposing a second start or losing the source in search', () => {
    const source = { id: 'incoming', type: 'event', data: { event: 'INCOMING' }, position: { x: 30, y: 10 } };
    state.nodes = [source];
    state.connectionEnd = connectionEnd(source);
    render(<Canvas />);
    fireEvent.mouseUp(screen.getByTestId('react-flow'), { clientX: 710, clientY: 340 });
    expect(screen.getByRole('button', { name: 'Answer' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Ringing' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'MakeCall' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All commands and events' }));
    expect(screen.queryByRole('tab', { name: 'Instances' })).not.toBeInTheDocument();
    const search = screen.getByRole('searchbox');
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: 'trunk' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(state.addElements).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: 'timeout' } });
    fireEvent.keyDown(search, { key: 'Enter' });

    const [[node], [edge]] = state.addElements.mock.calls[0];
    expect(node).toMatchObject({ type: 'event', position: { x: 710 }, data: { event: 'Timeout', timeout: 10000 } });
    expect(edge).toMatchObject({ source: 'incoming', target: node.id });
  });

  it('leaves the graph untouched when cancelling or when the output becomes occupied', () => {
    state.nodes = [{ id: 'call', type: 'command', selected: true, data: { command: 'MakeCall' }, position: { x: 0, y: 0 } }];
    const { rerender } = render(<Canvas />);
    const next = screen.getByRole('button', { name: 'Add next component' });
    fireEvent.click(next);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Connected' }), { key: 'Escape' });
    expect(next).toHaveFocus();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(next);
    fireEvent.pointerDown(screen.getByTestId('react-flow'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(next);
    state.edges = [{ source: 'call', target: 'connected' }];
    rerender(<Canvas />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(next).not.toBeInTheDocument();
    expect(state.addElements).not.toHaveBeenCalled();
  });

  it('ignores existing targets, non-pane releases and drags from used outputs', () => {
    const source = { id: 'phone', type: 'phone', position: { x: 0, y: 0 }, data: {} };
    const target = { id: 'answer', type: 'command', position: { x: 400, y: 0 }, data: { command: 'Answer' } };
    state.nodes = [source, target];
    const end = connectionEnd(source);
    const { rerender } = render(<Canvas />);
    const pane = screen.getByTestId('react-flow');
    state.connectionEnd = connectionEnd(source, target);
    fireEvent.mouseUp(pane);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    state.connectionEnd = { ...state.connectionEnd, isValid: false };
    fireEvent.mouseUp(pane);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    state.connectionEnd = end;
    fireEvent.click(screen.getByRole('button', { name: 'Show minimap' }));
    fireEvent.mouseUp(screen.getByTestId('minimap'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    state.edges = [{ source: 'phone', target: 'answer' }];
    rerender(<Canvas />);
    fireEvent.mouseUp(pane);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(state.addElements).not.toHaveBeenCalled();
  });

  it('lets an operator inspect the read-only live graph and return to SIP tests without starting another run', async () => {
    state.nodes = [
      { id: 'phone', type: 'phone', data: { dn: '100' } },
      { id: 'dial', type: 'command', data: { command: 'MakeCall' } },
    ];
    state.edges = [{ id: 'line', source: 'phone', target: 'dial' }];
    const { rerender } = render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run test' })).toBeEnabled());
    state.executionStatus = 'running';
    state.activeExecutionScenarioId = state.scenarioId;
    rerender(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'View live flow' }));
    expect(screen.getByTestId('react-flow')).toBeVisible();
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-nodes-draggable', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));
    expect(screen.getByRole('button', { name: 'Run test' })).toBeDisabled();
    expect(state.runScenarioTest).not.toHaveBeenCalled();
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
      expect(state.showExecutionTimeline).not.toHaveBeenCalled();
      expect(state.resetExecution).toHaveBeenCalledWith({ clearInspection: false });
      expect(state.startScenario).toHaveBeenCalledWith('scenario-1');
    });
  });

  it('checks the received INVITE, locally sent answer and received ACK on an inbound-only scenario', async () => {
    state.nodes = [
      { id: 'phone', type: 'phone', data: { dn: '100', wsPeerDn: '200', register: false } },
      { id: 'arrive', type: 'event', data: { event: 'Incoming' } },
      { id: 'answer', type: 'command', data: { command: 'Answer' } },
      { id: 'end', type: 'command', data: { command: 'Release' } },
    ];
    render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Expected SIP responses' }))
      .toHaveValue('CALL RX INVITE -> TX INVITE=200 -> RX ACK'));
  });

  it.each([
    { commands: ['MakeCall', 'Cancel'], expected: 'CANCEL=200\nINVITE=487' },
    { commands: ['Cancel', 'Answer'], expected: 'INVITE=200' },
    { commands: ['Release', 'Cancel'], expected: 'INVITE=200' },
    { commands: ['Ringing'], expected: 'INVITE=200' },
  ])('chooses SIP checks for $commands without mistaking a receiver wait for an outbound CANCEL', async ({ commands, expected }) => {
    state.nodes = [
      ...commands.map((command) => ({ id: command, type: 'command', data: { command } })),
      { id: 'receiver', type: 'event', data: { event: 'Disconnected', requireCancel: true } },
    ];
    render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Expected SIP responses' })).toHaveValue(expected));
    expect(state.runScenarioTest).not.toHaveBeenCalled();
  });

  it('prefills a starter scenario’s SIP test rules without running the test', async () => {
    state.scenarioId = 'builtin-check-prack';
    state.loadedScenarioId = state.scenarioId;
    state.listBuiltInChecks.mockResolvedValue([
      { scenarioId: 'builtin-check-call-audio', expectations: ['INVITE=200'] },
      { scenarioId: 'builtin-check-prack', expectations: ['PRACK RX INVITE=180 ON caller', 'PRACK TX INVITE=180 ON receiver'] },
    ]);
    render(<Canvas />);

    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));

    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Expected SIP responses' }))
      .toHaveValue('PRACK RX INVITE=180 ON caller\nPRACK TX INVITE=180 ON receiver'));
    expect(screen.getByRole('button', { name: 'Run test' })).toBeEnabled();
    expect(state.runScenarioTest).not.toHaveBeenCalled();
  });

  it('runs checks on the saved scenario and opens the ladder for a retained failure', async () => {
    state.nodes = [{ id: 'load', type: 'trunkPool', data: { label: 'Capacity pool', cps: 12, maxCall: 120, concurrencyCall: 8 } }];
    state.edges = [{ id: 'load-link', source: 'load', target: 'call' }];
    const rule = 'CALL TX INVITE -> RX INVITE=200 <= 500ms -> TX ACK';
    state.runScenarioTest.mockImplementationOnce(async () => {
      const { addActionLog } = useExecutionStore.getState().actions;
      addActionLog({ timestamp: 10, instanceId: 'trunk', nodeId: 'call', level: 'info', source: 'sip', message: '', sipMessage: { callId: 'sequence-2', direction: 'received', messageType: 'response', method: 'INVITE', responseCode: 486, reasonPhrase: 'Busy Here' } });
      addActionLog({ timestamp: 20, instanceId: 'trunk', nodeId: 'call', level: 'info', source: 'sip', message: '', sipMessage: { callId: 'sequence-20', direction: 'sent', messageType: 'request', method: 'OPTIONS' } });
      return {
        historyError: '',
        result: {
          passed: false,
          execution: 'completed',
          metrics: {
            attempted: 1, answered: 0, asr: 0, p95: 62, responseSamples: 1,
            rtp: { windows: 2, lossWindows: 1, jitterWindows: 1, mosWindows: 1, received: 99, lost: 1, lossPercent: 1, jitterMs: 3.25, mos: 4.31 },
          },
          gates: [{ metric: 'asr', operator: '>=', limit: 99, actual: 0, passed: false }],
          checks: [{ method: 'INVITE', code: 200, observedCodes: [486], passed: false }],
          evidence: { INVITE: [{ direction: 'received', code: 486, reason: 'Busy Here', callId: 'call-42' }] },
          callChecks: [{
            rule, passed: false, calls: 2, passedCalls: 0,
            failures: [
              { callId: 'sequence-2', instance: 'trunk', step: 'RX INVITE=200', limitMs: 500, reason: 'Expected response was not observed' },
              { callId: 'discarded', instance: 'trunk', step: 'TX ACK', reason: 'Expected request was not observed' },
            ],
          }],
        },
      };
    });
    render(<Canvas />);

    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));
    expect(within(screen.getByRole('region', { name: 'Load profile' })).getByText('Capacity pool')).toBeVisible();
    expect(screen.getByDisplayValue('12')).toBeVisible();
    fireEvent.change(screen.getByRole('textbox', { name: 'Expected SIP responses' }), { target: { value: `INVITE=200\nREGISTER=200\n${rule}` } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Metric thresholds (optional)' }), { target: { value: 'asr>=99' } });
    const run = screen.getByRole('button', { name: 'Run test' });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);

    const results = screen.getByRole('button', { name: 'Test results' });
    await waitFor(() => expect(results).toBeEnabled());
    fireEvent.click(results);
    await screen.findByText('486 Busy Here');
    expect(screen.getByText('1.00%')).toBeVisible();
    expect(screen.getByText('3.25 ms')).toBeVisible();
    expect(screen.getByText('4.31')).toBeVisible();
    expect(screen.getByText(/Eligible \/ attempted windows: Packet loss 1\/2/)).toBeVisible();
    expect(screen.getByText('call-42')).toBeVisible();
    expect(screen.getByText('Observed: 486', { exact: true })).toBeVisible();
    expect(state.saveNow).toHaveBeenCalledWith({ force: true });
    expect(screen.getByText('asr>=99', { exact: true })).toBeVisible();
    expect(state.runScenarioTest).toHaveBeenCalledWith('scenario-1', ['INVITE=200', 'REGISTER=200', rule], 'asr>=99', expect.any(String));
    expect(state.saveNow.mock.invocationCallOrder[0]).toBeLessThan(state.runScenarioTest.mock.invocationCallOrder[0]);
    expect(state.startScenario).not.toHaveBeenCalled();
    expect(state.showExecutionTimeline).not.toHaveBeenCalled();
    expect(screen.getByText('discarded')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'discarded' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'sequence-2' }));
    expect(screen.getByRole('searchbox', { name: 'Filter by Call-ID' })).toHaveValue('sequence-2');
    expect(screen.getByRole('button', { name: '486 Busy Here raw SIP message' })).toBeVisible();
  });

  it('lists SIP and SDP problems with a unitless problems gate and opens the first offending call', async () => {
    const raw = 'SIP/2.0 200 OK\r\nCall-ID: codec-1\r\n\r\nm=audio 5000 RTP/AVP 9\r\n';
    state.runScenarioTest.mockImplementationOnce(async () => {
      useExecutionStore.getState().actions.addActionLog({ timestamp: 10, instanceId: 'caller', nodeId: 'call', level: 'info', source: 'sip', message: '', sipMessage: { callId: 'codec-1', direction: 'received', messageType: 'response', method: 'INVITE', responseCode: 200, reasonPhrase: 'OK' } });
      return {
        historyError: '',
        result: {
          passed: false,
          execution: 'completed',
          metrics: {
            attempted: 1, answered: 1, asr: 100, p95: 4, responseSamples: 1, sipMessages: 9, sipProblems: 2, protocolKindsDropped: 4,
            rtp: { windows: 0, lossWindows: 0, jitterWindows: 0, mosWindows: 0, received: 0, lost: 0 },
          },
          gates: [{ metric: 'problems', operator: '<=', limit: 0, actual: 2, passed: false, reason: 'observed 2 does not meet <=0' }],
          checks: [],
          evidence: {},
          protocolChecks: [{
            direction: 'received', message: '200 (INVITE)', count: 2, callId: 'codec-1', instance: 'caller', raw, rewritten: true, example: 'audio',
            problem: 'offer/answer: the answer has no media format in common with the offer',
          }],
        },
      };
    });
    render(<Canvas />);

    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Metric thresholds (optional)' }), { target: { value: 'problems<=0' } });
    const run = screen.getByRole('button', { name: 'Run test' });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    const results = screen.getByRole('button', { name: 'Test results' });
    await waitFor(() => expect(results).toBeEnabled());
    fireEvent.click(results);

    const section = await screen.findByRole('region', { name: 'SIP and SDP checks' });
    expect(section).toHaveTextContent('2 problems (1 kind) in 9 messages');
    expect(section).toHaveTextContent('Received 200 (INVITE)');
    expect(section).toHaveTextContent('the answer has no media format in common with the offer');
    expect(section).toHaveTextContent('4 more kinds not listed');
    expect(section).toHaveTextContent('audio');
    expect(section).toHaveTextContent('×2');
    expect(screen.getByText('Observed: 2', { exact: true })).toBeVisible();
    fireEvent.click(within(section).getByText('Show message (rewritten copy)'));
    expect(within(section).getByText(/m=audio 5000 RTP\/AVP 9/)).toBeVisible();
    fireEvent.click(within(section).getByRole('button', { name: 'codec-1' }));
    expect(screen.getByRole('searchbox', { name: 'Filter by Call-ID' })).toHaveValue('codec-1');
  });

  it('reports no problems in the messages checked', async () => {
    state.runScenarioTest.mockResolvedValueOnce({
      historyError: '',
      result: {
        passed: true, execution: 'completed', gates: [], checks: [], evidence: {},
        metrics: { attempted: 1, answered: 1, responseSamples: 1, sipMessages: 6, sipProblems: 0, rtp: { windows: 0, lossWindows: 0, jitterWindows: 0, mosWindows: 0, received: 0, lost: 0 } },
      },
    });
    render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));
    const run = screen.getByRole('button', { name: 'Run test' });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    const results = screen.getByRole('button', { name: 'Test results' });
    await waitFor(() => expect(results).toBeEnabled());
    fireEvent.click(results);
    expect(await screen.findByRole('region', { name: 'SIP and SDP checks' })).toHaveTextContent('No SIP or SDP problems found in 6 checked messages.');
  });

  it('updates the live pool chart before the test returns and ignores other runs', async ({ onTestFinished }) => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    state.nodes = [{ id: 'pool', type: 'trunkPool', data: { label: 'QA pool', cps: 8, maxCall: 20, concurrencyCall: 6 } }];
    state.edges = [{ id: 'link', source: 'pool', target: 'call' }];
    const { promise, resolve: complete } = Promise.withResolvers<{ result: { passed: boolean; execution: string }; historyError: string }>();
    state.runScenarioTest.mockReturnValueOnce(promise);
    let receive: (event: unknown) => void = () => { throw new Error('no live data listener'); };
    state.onEvent.mockImplementationOnce((_name, listener: typeof receive) => {
      receive = listener;
      return vi.fn();
    });
    render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));
    const run = screen.getByRole('button', { name: 'Run test' });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(state.runScenarioTest).toHaveBeenCalled());
    const runId = state.runScenarioTest.mock.calls[0][3];
    const sample = { poolId: 'pool', elapsedMs: 1000, cps: 5, targetCps: 8, active: 3, peakActive: 4, started: 5, failed: 1, final: false };
    act(() => receive({ data: { runId: 'other', sample } }));
    expect(screen.queryByText('Started 5')).not.toBeInTheDocument();
    act(() => receive({ data: { runId, sample } }));
    expect(screen.getByRole('img', { name: 'Measured CPS' })).toBeVisible();
    expect(screen.getByText('Started 5')).toBeVisible();
    act(() => {
      const { addActionLog } = useExecutionStore.getState().actions;
      addActionLog({ timestamp: 10, instanceId: 'trunk', nodeId: 'pool', level: 'info', source: 'sip', message: '', sipMessage: { callId: 'lab-first', direction: 'sent', messageType: 'request', method: 'INVITE' } });
      addActionLog({ timestamp: 20, instanceId: 'trunk', nodeId: 'pool', level: 'info', source: 'sip', message: '', sipMessage: { callId: 'lab-first', direction: 'received', messageType: 'response', method: 'INVITE', responseCode: 486, reasonPhrase: 'Busy Here' } });
      addActionLog({ timestamp: 30, instanceId: 'trunk', nodeId: 'pool', level: 'info', source: 'sip', message: '', sipMessage: { callId: 'lab-latest', direction: 'sent', messageType: 'request', method: 'OPTIONS' } });
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /lab-first/ }));
    expect(screen.getByRole('button', { name: '486 Busy Here raw SIP message' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'OPTIONS raw SIP message' })).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Measured CPS' })).toBeVisible();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter by Call-ID' }), { target: { value: 'lab-latest' } });
    expect(screen.getByRole('button', { name: 'OPTIONS raw SIP message' })).toBeVisible();
    expect(screen.queryByText('lab-first')).not.toBeInTheDocument();
    await act(async () => {
      receive({ data: { runId, sample: { ...sample, elapsedMs: 2000, active: 0, started: 8, failed: 2, final: true } } });
      complete({ result: { passed: true, execution: 'completed' }, historyError: '' });
    });
    expect(screen.getByText('Started 8')).toBeVisible();
    expect(screen.getByText('Final samples')).toBeVisible();
    act(() => useExecutionStore.getState().actions.reset());
    expect(screen.getByRole('button', { name: 'OPTIONS raw SIP message' })).toBeVisible();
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
    expect(state.showExecutionTimeline).not.toHaveBeenCalled();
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
    expect(state.showExecutionTimeline).not.toHaveBeenCalled();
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
    expect(state.showExecutionTimeline).not.toHaveBeenCalled();
    expect(state.resetExecution).toHaveBeenCalledWith({ clearInspection: false });
    expect(state.startScenario).toHaveBeenCalledWith('scenario-1');
  });

  it('adds a searched step where the operator double clicks',()=>{
    render(<Canvas/>);
    fireEvent.doubleClick(screen.getByTestId('react-flow'),{clientX:410,clientY:220});
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'PlayAudio'}});
    fireEvent.keyDown(screen.getByRole('searchbox'),{key:'Enter'});
    expect(state.addElements.mock.calls[0][0][0]).toMatchObject({position:{x:410,y:220},data:{command:'PlayAudio',builtinAudio:'hello-ko'}});
  });

  it('locks editing during execution while keeping access to the SIP ladder',()=>{
    state.executionStatus='running';
    state.activeExecutionScenarioId=state.scenarioId;
    state.nodes=[{id:'caller',type:'phone',data:{dn:'4000'}}];
    render(<Canvas/>);
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-nodes-draggable','false');
    expect(screen.getByTestId('react-flow')).toHaveAttribute('data-nodes-connectable','false');
    expect(screen.queryByRole('button',{name:'Add node'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'SIP ladder'}));
    expect(state.showExecutionTimeline).toHaveBeenCalledOnce();
  });

  it('clears the running state immediately after stopping execution', async () => {
    state.executionStatus = 'running';
    state.activeExecutionScenarioId = 'scenario-1';

    render(<Canvas />);

    fireEvent.click(screen.getByTestId('canvas-toolbar-run'));

    await waitFor(() => {
      expect(state.stopScenario).toHaveBeenCalledTimes(1);
      expect(state.syncEngineRunningState).toHaveBeenCalledWith(false, null, undefined, {
        recordLastResult: false,
        clearInspection: true,
      });
    });
    expect(state.showExecutionTimeline).not.toHaveBeenCalled();
  });

  it.each([
    { start: 'a phone that registers with a profile', type: 'phone', data: { dn: '0200', register: true, registerAuth: true }, offered: true },
    { start: 'a legacy SIP instance that registers with a profile', type: 'sipInstance', data: { dn: '0200', registerAuth: true }, offered: true },
    { start: 'a phone pool that registers with a profile', type: 'phonePool', data: { startDn: '1000', endDn: '1099', register: true, registerAuth: true }, offered: true },
    { start: 'a legacy start pool that registers with a profile', type: 'startPool', data: { startDn: '1000', endDn: '1099', registerAuth: true }, offered: true },
    { start: 'a phone that registers without authentication', type: 'phone', data: { dn: '0200', register: true }, offered: false },
    { start: 'a phone whose authentication is switched off', type: 'phone', data: { dn: '0200', register: true, registerAuth: false }, offered: false },
    { start: 'a WebSocket server phone', type: 'phone', data: { dn: '0200', wsPeerDn: '0300', registerAuth: true }, offered: false },
    { start: 'a loopback peer', type: 'phone', data: { dn: '0200', loopbackPeerId: 'other', registerAuth: true }, offered: false },
    { start: 'a legacy SIP instance that does not register', type: 'sipInstance', data: { dn: '0200', register: false, registerAuth: true }, offered: false },
    { start: 'a phone pool that does not register', type: 'phonePool', data: { startDn: '1000', endDn: '1099', register: false, registerAuth: true }, offered: false },
    { start: 'a trunk', type: 'trunk', data: { ani: '0100888', register: false, registerAuth: true }, offered: false },
    { start: 'a trunk pool', type: 'trunkPool', data: { ani: '0100888', registerAuth: true }, offered: false },
  ])('offers the REGISTER profile of the open scenario in the run dock for $start: $offered', ({ type, data, offered }) => {
    state.nodes = [{ id: 'caller', type: 'trunk', data: { ani: '0100' } }, { id: 'start', type, data }];

    render(<Canvas />);

    const dock = within(screen.getByRole('group', { name: 'Scenario controls' }));
    expect(dock.getByTestId('canvas-toolbar-run')).toBeInTheDocument();
    expect(dock.queryAllByRole('button', { name: 'REGISTER profile for scenario-1' })).toHaveLength(offered ? 1 : 0);
  });

  it('does not offer a REGISTER profile from the nodes of another scenario that is still loaded', () => {
    state.nodes = [{ id: 'start', type: 'phone', data: { dn: '0200', register: true, registerAuth: true } }];
    state.loadedScenarioId = 'scenario-0';

    render(<Canvas />);

    expect(screen.queryByRole('button', { name: /REGISTER profile/ })).not.toBeInTheDocument();
  });

  it('offers the same REGISTER profile inside SIP tests only when the scenario registers with one', async () => {
    state.nodes = [
      { id: 'start', type: 'phone', data: { dn: '0200', register: true, registerAuth: true } },
      { id: 'dial', type: 'command', data: { command: 'MakeCall' } },
    ];
    const { rerender } = render(<Canvas />);
    fireEvent.click(screen.getByRole('button', { name: 'SIP tests' }));

    const tests = within(screen.getByRole('region', { name: 'SIP tests' }));
    expect(await tests.findByRole('button', { name: 'REGISTER profile for scenario-1' })).toBeVisible();

    state.nodes = [
      { id: 'start', type: 'phone', data: { dn: '0200', register: true } },
      { id: 'dial', type: 'command', data: { command: 'MakeCall' } },
    ];
    rerender(<Canvas />);

    expect(screen.getByRole('button', { name: 'Run test' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /REGISTER profile/ })).not.toBeInTheDocument();
  });
});
