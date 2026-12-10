import { useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { FlaskConical } from 'lucide-react';
import { toast } from 'sonner';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Controls,
  MarkerType,
  useReactFlow,
  type OnSelectionChangeParams,
  type Node,
  type Edge,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import { Button } from '@/components/ui/button';
import { useScenarioSaveStatus } from '@/features/scenario/store/scenario-store';
import { useWorkspacePanelActions } from '@/layouts/store/workspace-panel-store';
import {
  useFlowEditorActions,
  useFlowEditorEdges,
  useFlowEditorHorizontalLine,
  useFlowEditorNodes,
  useFlowEditorVerticalLine,
} from '../store/flow-editor-context';
import {
  useExecutionActiveScenarioId,
  useExecutionActions,
  useExecutionNodeStates,
  useExecutionStatus,
} from '@/features/execution/store/execution-store';
import { ScenarioTestWorkspace } from '@/features/execution/components/scenario-test-workspace';
import { useEngineApi } from '@/features/execution/hooks/use-engine-api';
import { useEngineRunningSync } from '@/features/execution/hooks/use-engine-running-sync';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { useKeyBinding } from '../hooks/use-key-binding';
import { useSelect } from '../hooks/use-select';
import { useValidation } from '../hooks/use-validation';
import { wouldCreateCycle } from '../lib/validation';
import { BRANCH_EDGE_COLORS, edgeTypes } from '../edges/branch-edge';
import { nodeTypes } from './nodes';
import { CanvasToolbar } from './canvas-toolbar';
import { CanvasMinimap } from './canvas-minimap';
import { HelperLines } from './helper-lines';
import { INSTANCE_COLORS, DEFAULT_CODECS, START_POOL_TITLE, isPoolNodeType, isStartSourceNodeType } from '../types/scenario';
import type { EdgeAnimationMessage } from '@/features/execution/types/execution';
import { formatEventLabel } from '../lib/event-label';
import { createFlowNodeID } from '../lib/flow-ids';
import { getIncomingProgressEdge } from '../lib/execution-progress';
import { applyEventTimeoutDefault } from '../lib/event-defaults';
import { getInstanceDisplayName } from '../lib/instance-key';

export function Canvas() {
  const { screenToFlowPosition } = useReactFlow();
  const { resolvedTheme } = useTheme();
  const { messages } = useI18n();
  const copy = messages.flowEditor;
  const shortcutTargetRef = useRef<HTMLDivElement>(null);
  const { selectNode } = useSelect();
  const { validateAndNotify } = useValidation();
  useKeyBinding();

  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const loadProfile = useMemo(() => {
    const linkedSources = new Set(edges.map((edge) => edge.source));
    return nodes.filter((node) => isPoolNodeType(node.type) && linkedSources.has(node.id)).map((node) => ({
      id: node.id,
      label: getInstanceDisplayName(node),
      cps: String(node.data.cps ?? 1),
      concurrent: String(node.data.concurrencyCall ?? 1),
      total: String(node.data.maxCall ?? 1),
    }));
  }, [edges, nodes]);
  const { scenarioId: currentScenarioId, scenarioName, testRunId } = useCurrentFlowScenario();
  const [testScenarioId, setTestScenarioId] = useState(testRunId ? currentScenarioId : null);
  const testTriggerRef = useRef<HTMLButtonElement>(null);
  const testOpen = Boolean(currentScenarioId && testScenarioId === currentScenarioId);
  useEffect(() => {
    if (testRunId) setTestScenarioId(currentScenarioId);
  }, [currentScenarioId, testRunId]);
  useEngineRunningSync(currentScenarioId);
  const saveStatus = useScenarioSaveStatus();
  const activeScenarioId = useExecutionActiveScenarioId();
  const { showExecutionTimeline } = useWorkspacePanelActions();
  const horizontalLine = useFlowEditorHorizontalLine();
  const verticalLine = useFlowEditorVerticalLine();
  const {
    saveNow,
    onNodesChange,
    onEdgesChange,
    onConnect,
    addNode,
    setSelectedNode,
    setDirty,
  } = useFlowEditorActions();

  const status = useExecutionStatus();
  const nodeStates = useExecutionNodeStates();
  const { syncEdgeAnimations, reset, syncEngineRunningState } = useExecutionActions();
  const { startScenario, runScenarioTest, listScenarioTestRuns, saveScenarioTestReport, stopScenario } = useEngineApi();
  const incomingEdgesByTarget = useMemo(() => {
    const edgeMap = new Map<string, Edge[]>();

    edges.forEach((edge) => {
      const targetEdges = edgeMap.get(edge.target) ?? [];
      targetEdges.push(edge);
      edgeMap.set(edge.target, targetEdges);
    });

    return edgeMap;
  }, [edges]);

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();

    const dragType = event.dataTransfer.getData('application/reactflow');

    if (!dragType) {
      return;
    }

    const position = screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });

    let nodeType: string;
    let nodeData: Record<string, unknown>;

    if (dragType === 'phone' || dragType === 'trunk') {
      const instanceCount = nodes.filter((n) => n.type === 'phone' || n.type === 'trunk' || n.type === 'sipInstance').length;
      nodeType = dragType;
      nodeData = {
        label: '',
        ...(dragType === 'phone' ? { dn: '', register: true } : { register: false }),
        color: INSTANCE_COLORS[instanceCount % INSTANCE_COLORS.length],
        codecs: [...DEFAULT_CODECS],
      };
    } else if (dragType === 'phonePool' || dragType === 'trunkPool') {
      const poolCount = nodes.filter((n) => n.type === 'phonePool' || n.type === 'trunkPool' || n.type === 'startPool').length;
      nodeType = dragType;
      nodeData = {
        label: dragType === 'phonePool' ? START_POOL_TITLE : 'Trunk Pool',
        ...(dragType === 'phonePool'
          ? { startDn: '', endDn: '', register: true }
          : { register: false }),
        cps: 1,
        maxCall: 1,
        concurrencyCall: 1,
        color: INSTANCE_COLORS[poolCount % INSTANCE_COLORS.length],
        codecs: [...DEFAULT_CODECS],
      };
    } else if (dragType.startsWith('command-')) {
      // Parse command name from type string (e.g., 'command-MakeCall' -> 'MakeCall')
      const commandName = dragType.replace('command-', '');
      nodeType = 'command';
      nodeData = {
        label: commandName,
        command: commandName,
      };
    } else if (dragType.startsWith('event-')) {
      // Parse event name from type string (e.g., 'event-Incoming' -> 'Incoming')
      const eventName = dragType.replace('event-', '');
      nodeType = 'event';
      nodeData = {
        label: formatEventLabel(eventName),
        event: eventName,
      };
    } else {
      // Fallback for unknown types
      nodeType = dragType;
      nodeData = { label: `${dragType} node` };
    }

    const newNode = applyEventTimeoutDefault({
      id: createFlowNodeID(),
      type: nodeType,
      position,
      data: nodeData,
    } as Node);

    addNode(newNode);
  };

  const onDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  };

  const onNodeClick = (_event: React.MouseEvent, node: Node) => {
    selectNode(node.id);
  };

  const onPaneClick = () => {
    setSelectedNode(null);
  };

  const onNodeDragStop = () => {
    // Mark as dirty when node drag completes (position changes)
    setDirty(true);
  };

  // Keep running edge streams in sync with the current execution state.
  useEffect(() => {
    if (status !== 'running') {
      syncEdgeAnimations([]);
      return;
    }

    const nextAnimations = new Map<string, EdgeAnimationMessage>();

    Object.entries(nodeStates).forEach(([nodeId, nodeState]) => {
      if (nodeState.status !== 'running') {
        return;
      }

      const incomingEdge = getIncomingProgressEdge(nodeId, incomingEdgesByTarget, nodeStates);
      if (!incomingEdge) {
        return;
      }

      nextAnimations.set(incomingEdge.id, {
        id: incomingEdge.id,
        edgeId: incomingEdge.id,
        method: 'progress',
        timestamp: nodeState.startedAt ?? Date.now(),
        duration: 1_200,
      });
    });

    syncEdgeAnimations([...nextAnimations.values()]);
  }, [status, nodeStates, incomingEdgesByTarget, syncEdgeAnimations]);

  const isValidConnection = (connection: Edge | { source: string; target: string; sourceHandle?: string | null }) => {
    // Prevent self-connections
    if (connection.source === connection.target) {
      return false;
    }

    // Prevent connecting TO a start source node (they have no target handle)
    const targetNode = nodes.find((node) => node.id === connection.target);
    if (targetNode && isStartSourceNodeType(targetNode.type)) {
      return false;
    }

    // Prevent duplicate connections from the same source node
    const existingEdge = edges.find((edge) => edge.source === connection.source);
    if (existingEdge) {
      return false;
    }

    // Prevent cycles using DFS
    if (wouldCreateCycle(nodes, edges, { source: connection.source, target: connection.target })) {
      return false;
    }

    return true;
  };

  const connectionLineStyle = { stroke: BRANCH_EDGE_COLORS.default, strokeWidth: 1.5 };
  const defaultEdgeOptions = {
    type: 'branch',
    markerEnd: {
      type: MarkerType.ArrowClosed,
      width: 12,
      height: 12,
      color: BRANCH_EDGE_COLORS.default,
    },
  };

  // Keep the canvas visually quiet so nodes stand out.
  const backgroundColor = resolvedTheme === 'dark' ? '#3a3a3c' : '#d2d2d7';

  const handleSave = async () => {
    if (!currentScenarioId) {
      toast.error(copy.noScenarioSelected);
      return;
    }

    try {
      await saveNow({ force: true });
      toast.success(copy.saveSuccess);
    } catch (error) {
      toast.error(formatMessage(copy.errors.saveFailed, { error: String(error) }));
    }
  };

  const isCurrentScenarioRunning =
    status === 'running' && activeScenarioId === currentScenarioId;

  const canRunCurrentScenario =
    Boolean(currentScenarioId) &&
    (isCurrentScenarioRunning || status !== 'running');

  const prepareRun = async () => {
    if (!validateAndNotify()) return false;
    await saveNow({ force: true });
    reset({ clearInspection: false });
    return true;
  };

  const handleRunToggle = async () => {
    if (isCurrentScenarioRunning) {
      try {
        await stopScenario();
        syncEngineRunningState(false, null, undefined, {
          recordLastResult: false,
          clearInspection: true,
        });
      } catch (error) {
        toast.error(formatMessage(copy.errors.stopFailed, { error: String(error) }));
      }
      return;
    }

    if (!currentScenarioId) {
      toast.error(copy.noScenarioSelected);
      return;
    }

    try {
      if (await prepareRun()) {
        showExecutionTimeline();
        await startScenario(currentScenarioId);
      }
    } catch (error) {
      toast.error(formatMessage(copy.errors.startFailed, { error: String(error) }));
    }
  };

  const handleSelectionChange = ({ nodes: selectedNodes }: OnSelectionChangeParams<Node, Edge>) => {
    setSelectedNode(selectedNodes.length === 1 ? selectedNodes[0].id : null);
  };

  const testWorkspace = currentScenarioId && (
    <ScenarioTestWorkspace
      key={`${currentScenarioId}:${testRunId ?? ''}`}
      open={testOpen}
      scenarioId={currentScenarioId}
      initialRunId={testRunId}
      listRuns={listScenarioTestRuns}
      scenarioName={scenarioName || currentScenarioId}
      loadProfile={loadProfile}
      engineRunning={status === 'running'}
      canStop={isCurrentScenarioRunning}
      onRun={async (expectations, gate, runId) => {
        if (await prepareRun()) return runScenarioTest(currentScenarioId, expectations, gate, runId);
      }}
      onStop={stopScenario}
      onExport={saveScenarioTestReport}
      onBack={() => {
        setTestScenarioId(null);
        requestAnimationFrame(() => testTriggerRef.current?.focus());
      }}
    />
  );

  const canvas = (
    <div
      id="xyflow"
      hidden={testOpen}
      ref={shortcutTargetRef}
      tabIndex={0}
      className="relative h-full bg-[#f5f5f7] outline-none dark:bg-black"
      onMouseDownCapture={() => shortcutTargetRef.current?.focus()}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onDrop={onDrop}
        onDragOver={onDragOver}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        onSelectionChange={handleSelectionChange}
        onNodeDragStop={onNodeDragStop}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        isValidConnection={isValidConnection}
        connectionLineStyle={connectionLineStyle}
        connectionLineType={ConnectionLineType.Bezier}
        connectOnClick={false}
        connectionRadius={28}
        nodesDraggable
        nodesConnectable
        defaultEdgeOptions={defaultEdgeOptions}
        fitView
      >
        <HelperLines horizontal={horizontalLine} vertical={verticalLine} />
        <Background variant={BackgroundVariant.Dots} gap={28} size={1} color={backgroundColor} />
        <Controls />
        <CanvasMinimap resolvedTheme={resolvedTheme} />
      </ReactFlow>
      <div className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2">
        <div className="pointer-events-auto flex items-center gap-1.5">
          <CanvasToolbar
            canSave={Boolean(currentScenarioId)}
            canRun={canRunCurrentScenario}
            isRunning={isCurrentScenarioRunning}
            onSave={() => {
              void handleSave();
            }}
            onRunToggle={() => {
              void handleRunToggle();
            }}
            saveStatus={saveStatus}
          />
          {currentScenarioId && (
            <Button ref={testTriggerRef} onClick={() => setTestScenarioId(currentScenarioId)} variant="outline" size="sm" className="h-8 rounded-lg border-border bg-card shadow-sm">
              <FlaskConical aria-hidden="true" /> {messages.scenarioTest.title}
            </Button>
          )}
        </div>
      </div>
    </div>
  );

  return <>{canvas}{testWorkspace}</>;
}
