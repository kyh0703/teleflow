import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as WailsRuntime from '@wailsio/runtime';
import type * as DesktopApp from '../../../../../bindings/teleflow/apps/desktop/app';

import { Canvas } from './canvas';
import { useExecutionStore } from '@/features/execution/store/execution-store';

const state = {
  nodes: [] as any[],
  edges: [] as any[],
  scenarioId: 'scenario-1',
  executionStatus: 'idle',
  activeExecutionScenarioId: null as string | null,
  nodeStates: {} as Record<string, { nodeId: string; status: string; startedAt?: number; completedAt?: number }>,
  syncEdgeAnimations: vi.fn(),
  saveNow: vi.fn(),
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

vi.mock('../../../../../bindings/teleflow/apps/desktop/app', async (importOriginal) => ({
  ...await importOriginal<typeof DesktopApp>(),
  ListBuiltInChecks: () => state.listBuiltInChecks(),
}));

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
  Controls: () => <div />,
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

describe('Canvas default interaction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useExecutionStore.getState().actions.reset();
    state.nodes = [];
    state.edges = [];
    state.scenarioId = 'scenario-1';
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
      expect(state.showExecutionTimeline).toHaveBeenCalledTimes(1);
      expect(state.resetExecution).toHaveBeenCalledWith({ clearInspection: false });
      expect(state.startScenario).toHaveBeenCalledWith('scenario-1');
    });
  });

  it('prefills a starter scenario’s SIP test rules without running the test', async () => {
    state.scenarioId = 'builtin-check-prack';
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
    expect(screen.getByText('Capacity pool')).toBeVisible();
    expect(screen.getByText('12', { exact: true })).toBeVisible();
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

  it('updates the live pool chart before the test returns and ignores other runs', async () => {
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
    expect(state.showExecutionTimeline).toHaveBeenCalledTimes(1);
    expect(state.resetExecution).toHaveBeenCalledWith({ clearInspection: false });
    expect(state.startScenario).toHaveBeenCalledWith('scenario-1');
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
});
