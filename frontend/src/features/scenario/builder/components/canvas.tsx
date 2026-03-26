import { useEffect, useRef } from 'react';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  Panel,
  useReactFlow,
  type OnSelectionChangeParams,
  type Node,
  type Edge,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import {
  useFlowEditorActions,
  useFlowEditorCanRedo,
  useFlowEditorCanUndo,
  useFlowEditorEdges,
  useFlowEditorHorizontalLine,
  useFlowEditorInteractionMode,
  useFlowEditorNodes,
  useFlowEditorVerticalLine,
} from '../store/flow-editor-context';
import {
  useExecutionActionLogs,
  useExecutionActiveScenarioId,
  useExecutionActions,
  useExecutionStatus,
} from '@/features/execution/store/execution-store';
import { useEngineApi } from '@/features/execution/hooks/use-engine-api';
import { useDelete } from '../hooks/use-delete';
import { useKeyBinding } from '../hooks/use-key-binding';
import { useSelect } from '../hooks/use-select';
import { wouldCreateCycle } from '../lib/validation';
import { edgeTypes } from '../edges/branch-edge';
import { nodeTypes } from './nodes';
import { CanvasToolbar } from './canvas-toolbar';
import { HelperLines } from './helper-lines';
import { ConnectionLine } from './connection-line';
import { ModeIndicator } from './mode-indicator';
import { INSTANCE_COLORS, DEFAULT_CODECS } from '../types/scenario';
import type { EdgeAnimationMessage } from '@/features/execution/types/execution';
import { formatEventLabel } from '../lib/event-label';
import { createFlowNodeID } from '../lib/flow-ids';
export function Canvas() {
  const { screenToFlowPosition } = useReactFlow();
  const { resolvedTheme } = useTheme();
  const shortcutTargetRef = useRef<HTMLDivElement>(null);
  const { canDelete, deleteSelected } = useDelete();
  const { selectNode } = useSelect();
  useKeyBinding();

  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const interactionMode = useFlowEditorInteractionMode();
  const { scenarioId: currentScenarioId } = useCurrentFlowScenario();
  const activeScenarioId = useExecutionActiveScenarioId();
  const horizontalLine = useFlowEditorHorizontalLine();
  const verticalLine = useFlowEditorVerticalLine();
  const canUndo = useFlowEditorCanUndo();
  const canRedo = useFlowEditorCanRedo();
  const {
    saveNow,
    onNodesChange,
    onEdgesChange,
    onConnect,
    addNode,
    setInteractionMode,
    setSelectedNode,
    setDirty,
    undo,
    redo,
  } = useFlowEditorActions();

  const status = useExecutionStatus();
  const actionLogs = useExecutionActionLogs();
  const { addEdgeAnimation, reset } = useExecutionActions();
  const { startScenario, stopScenario } = useEngineApi();
  const lastLogCountRef = useRef(0);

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

    if (dragType === 'sipInstance') {
      // Count existing SIP instances for color assignment
      const instanceCount = nodes.filter((n) => n.type === 'sipInstance').length;
      nodeType = 'sipInstance';
      nodeData = {
        label: '',
        dn: '',
        register: true,
        color: INSTANCE_COLORS[instanceCount % INSTANCE_COLORS.length],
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
      // Parse event name from type string (e.g., 'event-INCOMING' -> 'INCOMING')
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

    const newNode: Node = {
      id: createFlowNodeID(),
      type: nodeType,
      position,
      data: nodeData,
    };

    addNode(newNode);
  };

  const onDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  };

  const onNodeClick = (_event: React.MouseEvent, node: Node) => {
    if (interactionMode !== 'drag') {
      return;
    }

    selectNode(node.id);
  };

  const onPaneClick = () => {
    if (interactionMode !== 'drag') {
      return;
    }

    setSelectedNode(null);
  };

  const onNodeDragStop = () => {
    // Mark as dirty when node drag completes (position changes)
    setDirty(true);
  };

  // Trigger edge animations when sipMessage logs arrive
  useEffect(() => {
    if (status !== 'running') return;

    // Only process new logs
    if (actionLogs.length <= lastLogCountRef.current) {
      lastLogCountRef.current = actionLogs.length;
      return;
    }

    // Get new logs since last check
    const newLogs = actionLogs.slice(lastLogCountRef.current);
    lastLogCountRef.current = actionLogs.length;

    // Process each new log with sipMessage
    newLogs.forEach((log) => {
      if (!log.sipMessage) return;

      // Find outgoing edge from this node
      const outgoingEdge = edges.find((edge) => edge.source === log.nodeId);
      if (!outgoingEdge) return;

      // Create edge animation
      const animation: EdgeAnimationMessage = {
        id: crypto.randomUUID(),
        edgeId: outgoingEdge.id,
        method: log.sipMessage.method || '?',
        timestamp: Date.now(),
        duration: 1000,
      };

      addEdgeAnimation(animation);
    });
  }, [status, actionLogs, edges, addEdgeAnimation]);

  const isValidConnection = (connection: Edge | { source: string; target: string; sourceHandle?: string | null }) => {
    // Prevent self-connections
    if (connection.source === connection.target) {
      return false;
    }

    // Prevent connecting TO a SipInstance node (they have no target handle)
    const targetNode = nodes.find((node) => node.id === connection.target);
    if (targetNode && targetNode.type === 'sipInstance') {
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

  const connectionLineStyle = { stroke: '#cbd5e1', strokeWidth: 1.5 };
  const defaultEdgeOptions = {
    type: 'branch',
    markerEnd: {
      type: MarkerType.ArrowClosed,
      width: 12,
      height: 12,
      color: '#cbd5e1',
    },
  };

  // Keep the canvas visually quiet so nodes stand out.
  const backgroundColor = resolvedTheme === 'dark' ? '#334155' : '#e5e7eb';

  const handleDeleteSelected = () => {
    if (!canDelete) {
      return;
    }

    deleteSelected();
  };

  const handleSave = async () => {
    if (!currentScenarioId) {
      toast.error('No scenario selected. Create or select a scenario first.');
      return;
    }

    try {
      await saveNow();
      toast.success('Scenario saved successfully');
    } catch (error) {
      toast.error('Failed to save scenario: ' + error);
    }
  };

  const isCurrentScenarioRunning =
    status === 'running' && activeScenarioId === currentScenarioId;

  const canRunCurrentScenario =
    Boolean(currentScenarioId) &&
    (status !== 'running' || activeScenarioId === currentScenarioId);

  const handleRunToggle = async () => {
    if (isCurrentScenarioRunning) {
      try {
        await stopScenario();
      } catch (error) {
        toast.error('Failed to stop scenario: ' + error);
      }
      return;
    }

    if (!currentScenarioId) {
      toast.error('No scenario selected. Create or select a scenario first.');
      return;
    }

    try {
      reset();
      await startScenario(currentScenarioId);
    } catch (error) {
      toast.error('Failed to start scenario: ' + error);
    }
  };

  const handleSelectionChange = ({ nodes: selectedNodes }: OnSelectionChangeParams<Node, Edge>) => {
    if (interactionMode !== 'drag') {
      return;
    }

    setSelectedNode(selectedNodes.length === 1 ? selectedNodes[0].id : null);
  };

  return (
    <div
      id="xyflow"
      ref={shortcutTargetRef}
      tabIndex={0}
      className="relative h-full outline-none"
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
        connectionLineComponent={ConnectionLine}
        connectOnClick={interactionMode === 'connect'}
        connectionRadius={28}
        nodesDraggable={interactionMode === 'drag'}
        nodesConnectable={interactionMode === 'connect'}
        defaultEdgeOptions={defaultEdgeOptions}
        fitView
      >
        <Panel position="top-right">
          <CanvasToolbar
            canSave={Boolean(currentScenarioId)}
            canRun={canRunCurrentScenario}
            isRunning={isCurrentScenarioRunning}
            canUndo={canUndo}
            canRedo={canRedo}
            canDelete={canDelete}
            onSave={() => {
              void handleSave();
            }}
            onRunToggle={() => {
              void handleRunToggle();
            }}
            onUndo={undo}
            onRedo={redo}
            onDelete={handleDeleteSelected}
          />
        </Panel>

        <HelperLines horizontal={horizontalLine} vertical={verticalLine} />
        <Background variant={BackgroundVariant.Dots} gap={28} size={1} color={backgroundColor} />
        <Controls />
        <MiniMap />
      </ReactFlow>
      <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2">
        <div className="pointer-events-auto">
          <ModeIndicator
            mode={interactionMode}
            onToggle={() =>
              setInteractionMode(interactionMode === 'drag' ? 'connect' : 'drag')
            }
          />
        </div>
      </div>
    </div>
  );
}
