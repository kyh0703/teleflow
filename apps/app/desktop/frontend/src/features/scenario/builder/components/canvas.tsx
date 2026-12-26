import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { Activity, CornerDownRight, FlaskConical, Gauge, Network, Plus, Redo2, Smartphone, Undo2, Workflow, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  ReactFlow,
  ConnectionLineType,
  NodeToolbar,
  Position,
  useNodesInitialized,
  useReactFlow,
  useStore,
  type OnConnectEnd,
  type OnNodesChange,
  type OnSelectionChangeParams,
  type XYPosition,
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
  useFlowEditorCanRedo,
  useFlowEditorCanUndo,
  useFlowEditorEdges,
  useFlowEditorHorizontalLine,
  useFlowEditorLoadedScenarioId,
  useFlowEditorNodes,
  useFlowEditorSelectedNodeId,
  useFlowEditorVerticalLine,
} from '../store/flow-editor-context';
import {
  useExecutionActiveScenarioId,
  useExecutionActions,
  useExecutionNodeProgress,
  useExecutionNodeStates,
  useExecutionStatus,
} from '@/features/execution/store/execution-store';
import { ScenarioTestWorkspace } from '@/features/execution/components/scenario-test-workspace';
import { useEngineApi } from '@/features/execution/hooks/use-engine-api';
import { SaveScenarioCIBundle } from '../../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding';
import { useEngineRunningSync } from '@/features/execution/hooks/use-engine-running-sync';
import { ProfileChip } from '@/features/register-profiles/components/profile-chip';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { useKeyBinding } from '../hooks/use-key-binding';
import { useSelect } from '../hooks/use-select';
import { useValidation } from '../hooks/use-validation';
import { wouldCreateCycle } from '../lib/validation';
import { BRANCH_EDGE_COLORS, edgeTypes } from '../edges/branch-edge';
import { nodeTypes } from './nodes';
import { CanvasToolbar } from './canvas-toolbar';
import { CanvasTraffic } from './canvas-traffic';
import { CanvasNavigation, readViewport, saveViewport } from './canvas-navigation';
import { useCanvasActions } from './canvas-actions';
import { CanvasModeProvider } from '../store/canvas-mode';
import { FlowLanes } from './flow-lanes';
import { SipPlan } from './sip-plan';
import { activeGraph, insertBetween } from '../lib/editor-graph';
import { NodePalette, poolStarterOptions } from './node-palette';
import { createPoolStarter } from '../lib/pool-starter';
import { registersWithPbx } from '../lib/register-auth';
import { HelperLines } from './helper-lines';
import {
  INSTANCE_COLORS,
  DEFAULT_CODECS,
  PHONE_NODE_TITLE,
  TRUNK_NODE_TITLE,
  START_POOL_TITLE,
  TRUNK_POOL_TITLE,
  UPDATE_WAN_IP_TITLE,
  getPoolRole,
  isPoolNodeType,
  isPoolRole,
  isRoleTemplate,
  isStartSourceNodeType,
  type PoolRole,
  type StartPoolNode,
} from '../types/scenario';
import type { EdgeAnimationMessage } from '@/features/execution/types/execution';
import { formatEventLabel } from '../lib/event-label';
import { createFlowNodeID } from '../lib/flow-ids';
import { getIncomingProgressEdge } from '../lib/execution-progress';
import { applyEventTimeoutDefault } from '../lib/event-defaults';
import { getInstanceDisplayName } from '../lib/instance-key';
import { defaultCallExpectations } from '../lib/call-expectations';
import { findInsertionPosition } from '../lib/node-placement';
import { branchEdgeOptions, buildBranchEdge, isFailureEdge } from '../lib/flow-connection';
import { stackedNodeChanges } from '../lib/lane-layout';
import { nextNodeAnchor } from '../lib/next-node';

const connectionLineStyle = { stroke: BRANCH_EDGE_COLORS.default, strokeWidth: 1.5 };

interface NextPicker {
  scenarioId: string;
  sourceId?: string;
  edgeId?: string;
  failure?: boolean;
  at: XYPosition;
  drop?: XYPosition;
}

function nextPickerPosition({ x, y }: XYPosition) {
  const top = `clamp(0.875rem, ${y - 22}px, calc(100% - 22rem))`;
  return {
    left: `clamp(0.875rem, ${x + 8}px, calc(100% - 18.875rem))`,
    top,
    maxHeight: `min(26rem, calc(100% - ${top} - 4rem))`,
  };
}

export function Canvas() {
  const router = useRouter({ warn: false });
  const { screenToFlowPosition, fitView, getZoom, setCenter, setViewport, getViewport, getNode } = useReactFlow();
  const zoom = useStore((state) => state.transform[2]);
  const [preview, setPreview] = useState(false);
  const nodesReady = useNodesInitialized();
  const loadedScenarioId = useFlowEditorLoadedScenarioId();
  const fittedScenario = useRef<string | null>(null);
  const spacedScenario = useRef<string | null>(null);
  const fitStarter = useRef(false);
  const [palette, setPalette] = useState<'all' | NextPicker | null>(null);
  const nextPicker = palette === 'all' ? null : palette;
  const paletteOpen = palette !== null;
  const paletteTrigger = useRef<HTMLButtonElement>(null);
  const nextTrigger = useRef<HTMLButtonElement>(null);
  const failureTrigger = useRef<HTMLButtonElement>(null);
  const palettePanel = useRef<HTMLDivElement>(null);
  const pendingPlacement = useRef<{ id: string; anchor?: XYPosition } | null>(null);
  const { locale, messages } = useI18n();
  const canUndo = useFlowEditorCanUndo();
  const canRedo = useFlowEditorCanRedo();
  const undoLabel = locale === 'ko' ? '실행 취소' : 'Undo';
  const redoLabel = locale === 'ko' ? '다시 실행' : 'Redo';
  const copy = messages.flowEditor;
  const shortcutTargetRef = useRef<HTMLDivElement>(null);
  const { selectNode } = useSelect();
  const { validateAndNotify, validationErrors = [] } = useValidation(true);

  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const selectedNodeId = useFlowEditorSelectedNodeId();
  const canConnect = useStore((state) => state.nodesConnectable);
  const connecting = useStore((state) => state.connection.inProgress);
  const { linkedSources, successSources, failureSources } = useMemo(() => {
    const linkedSources = new Set<string>();
    const successSources = new Set<string>();
    const failureSources = new Set<string>();
    for (const edge of edges) {
      linkedSources.add(edge.source);
      (isFailureEdge(edge) ? failureSources : successSources).add(edge.source);
    }
    return { linkedSources, successSources, failureSources };
  }, [edges]);
  const hasTemplates = useMemo(() => nodes.some(node => isRoleTemplate(node.type, node.data)), [nodes]);
  const loadProfile = useMemo(() => {
    if (hasTemplates) return [];
    return nodes
      .filter((node): node is StartPoolNode =>
        isPoolNodeType(node.type) && getPoolRole(node.type, node.data) !== 'uas' && linkedSources.has(node.id))
      .map((node) => {
        const {
          cps = 1,
          concurrencyCall = 1,
          maxCall = 1,
          loadPlan,
          continueOnCallFailure,
          pbxHost,
          pbxPort,
          pbxTransport,
        } = node.data;
        const first = loadPlan?.stages?.[0];
        return {
          id: node.id,
          label: getInstanceDisplayName(node),
          cps: String(first?.cps ?? cps),
          concurrent: String(first?.concurrent ?? concurrencyCall),
          total: String(maxCall),
          endpoint: pbxHost
            ? `${pbxHost}${pbxPort ? `:${pbxPort}` : ''} · ${(pbxTransport || 'UDP').toUpperCase()}`
            : undefined,
          settings: { cps, concurrencyCall, maxCall, loadPlan, continueOnCallFailure },
        };
      });
  }, [hasTemplates, linkedSources, nodes]);
  const { scenarioId: currentScenarioId, scenarioName, testRunId, testWorkspace: showTests } = useCurrentFlowScenario();
  const [testScenarioId, setTestScenarioId] = useState(testRunId || showTests ? currentScenarioId : null);
  const testTriggerRef = useRef<HTMLButtonElement>(null);
  const canOpenTests = !hasTemplates && loadedScenarioId === currentScenarioId;
  const testOpen = Boolean(canOpenTests && currentScenarioId && testScenarioId === currentScenarioId);
  const roleGroups = useMemo(() => hasTemplates ? [] : nodes.flatMap(node => {
    const role = getPoolRole(node.type, node.data);
    if (!role || !linkedSources.has(node.id)) return [];
    return [{ id: node.id, role, startDn: String(node.data.startDn ?? ''), endDn: String(node.data.endDn ?? ''), manual: node.data.startPaused === true }];
  }), [hasTemplates, nodes, linkedSources]);
  const needsOperator = roleGroups.some(group => group.role === 'uas' || group.manual);
  const registering = useMemo(
    () => (loadedScenarioId === currentScenarioId ? nodes.filter(registersWithPbx) : []),
    [loadedScenarioId, currentScenarioId, nodes],
  );
  const status = useExecutionStatus();
  const activeScenarioId = useExecutionActiveScenarioId();
  const isCurrentScenarioRunning = status === 'running' && activeScenarioId === currentScenarioId;
  const [watchFlow, setWatchFlow] = useState(false);
  const monitoring = testOpen && isCurrentScenarioRunning && watchFlow;
  const workspaceVisible = testOpen && !monitoring;
  useEffect(() => {
    if (!isCurrentScenarioRunning) setWatchFlow(false);
  }, [isCurrentScenarioRunning]);
  const readOnly = isCurrentScenarioRunning || testOpen || !currentScenarioId || loadedScenarioId !== currentScenarioId;
  useKeyBinding(readOnly || preview);
  const design = useCanvasActions(nodes, edges, readOnly);
  useEffect(() => {
    const surface = shortcutTargetRef.current;
    if (!selectedNodeId || readOnly || !nodesReady || !surface) return;
    const observer = new ResizeObserver(() => {
      const node = getNode(selectedNodeId);
      if (!node || node.hidden || node.dragging) return;
      const view = getViewport();
      const x = view.x + node.position.x * view.zoom;
      const y = view.y + node.position.y * view.zoom;
      const right = x + (node.measured?.width ?? 184) * view.zoom;
      const bottom = y + (node.measured?.height ?? 92) * view.zoom;
      const dx = x < 24 ? 24 - x : Math.min(0, surface.clientWidth - 48 - right);
      const dy = y < 80 ? 80 - y : Math.min(0, surface.clientHeight - 92 - bottom);
      if (dx || dy) void setViewport({ ...view, x: view.x + dx, y: view.y + dy });
    });
    observer.observe(surface);
    return () => observer.disconnect();
  }, [selectedNodeId, readOnly, nodesReady, getNode, getViewport, setViewport]);
  const active = useMemo(() => activeGraph(nodes, edges), [nodes, edges]);
  useEffect(() => {
    setPalette(null);
    setPreview(false);
    pendingPlacement.current = null;
    fitStarter.current = false;
    design.reset();
  }, [currentScenarioId]);
  useEffect(() => {
    if (readOnly) setPalette(null);
  }, [readOnly]);
  const defaultExpectations = useMemo(() => {
    if (!testOpen || loadedScenarioId !== currentScenarioId) return;
    return defaultCallExpectations(nodes);
  }, [currentScenarioId, loadedScenarioId, nodes, testOpen]);
  const showStartOptions =
    currentScenarioId && loadedScenarioId === currentScenarioId && !nodes.length && !paletteOpen && !testOpen;

  const failureLabel = locale === 'ko' ? '실패 시 단계 추가' : 'Add failure step';
  const availableSource = (id: string | null, failure = false) => {
    if (!id || !canConnect || readOnly || design.hidden.has(id) || design.collapsed.has(id)) return;
    if ((failure ? failureSources : successSources).has(id)) return;
    const node = nodes.find((item) => item.id === id);
    if (!node || node.hidden || node.connectable === false || (failure && node.data.disabled)) return;
    if (isStartSourceNodeType(node.type)) return failure || linkedSources.has(id) ? undefined : node;
    if (node.type === 'command' || node.type === 'event') return node;
  };
  const selectedSource = connecting ? undefined : availableSource(selectedNodeId);
  const failureSource = connecting ? undefined : availableSource(selectedNodeId, true);
  const insertion = nextPicker?.edgeId ? edges.find((edge) => edge.id === nextPicker.edgeId) : undefined;
  const insertTarget = insertion && nodes.find(node => node.id === insertion.target);
  const nextSource =
    nextPicker?.scenarioId === currentScenarioId && nextPicker.sourceId
      ? insertion
        ? nodes.find((node) => node.id === insertion.source)
        : availableSource(nextPicker.sourceId, nextPicker.failure)
      : undefined;
  const paletteTitle = insertion
    ? locale === 'ko'
      ? '사이에 노드 삽입'
      : 'Insert between steps'
    : nextSource
      ? nextPicker?.failure ? failureLabel : messages.nextNode.add
      : messages.appSidebar.components;
  const openAt = (point: XYPosition, edgeId?: string) => {
    if (readOnly || !currentScenarioId || !shortcutTargetRef.current) return;
    const bounds = shortcutTargetRef.current.getBoundingClientRect();
    const sourceId = edgeId ? edges.find((e) => e.id === edgeId)?.source : undefined;
    if (edgeId && !sourceId) return;
    setPalette({
      scenarioId: currentScenarioId,
      at: { x: point.x - bounds.left, y: point.y - bounds.top },
      drop: screenToFlowPosition(point),
      edgeId,
      sourceId,
    });
  };

  const closePalette = () => {
    setPalette(null);
    const trigger = nextPicker ? (nextPicker.drop ? shortcutTargetRef : nextPicker.failure ? failureTrigger : nextTrigger) : paletteTrigger;
    trigger.current?.focus({ preventScroll: true });
  };

  const openNext = (sourceId: string, point: XYPosition, fromDrop = false, failure = false) => {
    if (!currentScenarioId || !availableSource(sourceId, failure)) return;
    const bounds = shortcutTargetRef.current!.getBoundingClientRect();
    setPalette({
      scenarioId: currentScenarioId,
      sourceId,
      failure,
      at: { x: point.x - bounds.left, y: point.y - bounds.top },
      drop: fromDrop ? screenToFlowPosition(point) : undefined,
    });
  };

  const onConnectEnd: OnConnectEnd = (event, { fromHandle, toHandle, toNode, isValid }) => {
    if (isValid !== null || toHandle || toNode || fromHandle?.type !== 'source' ||
      (fromHandle.id !== 'source' && fromHandle.id !== 'failure')) return;
    const point = 'changedTouches' in event ? event.changedTouches[0] : event;
    const target = 'changedTouches' in event ? document.elementFromPoint(point.clientX, point.clientY) : event.target;
    if (
      !(target instanceof Element) ||
      !target.classList.contains('react-flow__pane') ||
      !shortcutTargetRef.current?.contains(target)
    )
      return;
    openNext(fromHandle.nodeId, { x: point.clientX, y: point.clientY }, true, fromHandle.id === 'failure');
  };

  useEffect(() => {
    if ((nextPicker?.sourceId && !nextSource) || (nextPicker?.edgeId && !insertTarget)) setPalette(null);
  }, [nextPicker, nextSource, insertTarget]);

  useEffect(() => {
    if (!paletteOpen) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (
        !palettePanel.current?.contains(target) &&
        !paletteTrigger.current?.contains(target) &&
        !nextTrigger.current?.contains(target) &&
        !failureTrigger.current?.contains(target)
      ) {
        setPalette(null);
      }
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [paletteOpen]);

  useEffect(() => {
    if (
      !currentScenarioId ||
      currentScenarioId !== loadedScenarioId ||
      workspaceVisible ||
      (fittedScenario.current === currentScenarioId && !fitStarter.current)
    )
      return;
    if (!nodes.length) {
      fittedScenario.current = currentScenarioId;
      return;
    }
    if (!nodesReady) return;

    const frame = requestAnimationFrame(() => {
      fittedScenario.current = currentScenarioId;
      const stored = fitStarter.current ? null : readViewport(currentScenarioId);
      fitStarter.current = false;
      if (stored) void setViewport(stored);
      else void fitView({ padding: { x: '6%', top: '118px', bottom: '100px' }, maxZoom: 1.15 });
    });
    return () => cancelAnimationFrame(frame);
  }, [currentScenarioId, loadedScenarioId, nodesReady, nodes.length, workspaceVisible, fitView, setViewport]);
  useEffect(() => {
    if (testRunId || showTests) setTestScenarioId(currentScenarioId);
  }, [currentScenarioId, testRunId, showTests]);
  useEngineRunningSync(currentScenarioId);
  const saveStatus = useScenarioSaveStatus();
  const { showExecutionTimeline } = useWorkspacePanelActions();
  const horizontalLine = useFlowEditorHorizontalLine();
  const verticalLine = useFlowEditorVerticalLine();
  const {
    saveNow,
    undo,
    redo,
    toFlowJSON,
    onNodesChange,
    onEdgesChange,
    onConnect,
    addNode,
    addElements,
    commitGraph,
    updateNodeData,
    setRegisterAuth,
    setSelectedNode,
    setDirty,
  } = useFlowEditorActions();

  useEffect(() => {
    if (loadedScenarioId !== currentScenarioId || !loadedScenarioId || spacedScenario.current === loadedScenarioId) return;
    spacedScenario.current = loadedScenarioId;
    const changes = stackedNodeChanges(nodes, edges);
    if (changes.length) onNodesChange(changes);
  }, [loadedScenarioId, currentScenarioId, nodes, edges, onNodesChange]);

  const progress = useExecutionNodeProgress(loadedScenarioId);
  const nodeStates = useExecutionNodeStates(loadedScenarioId);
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

  const createNode = (dragType: string, position: XYPosition) => {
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
      const poolCount = nodes.filter(
        (n) => n.type === 'phonePool' || n.type === 'trunkPool' || n.type === 'startPool',
      ).length;
      nodeType = dragType;
      nodeData = {
        label: dragType === 'phonePool' ? START_POOL_TITLE : TRUNK_POOL_TITLE,
        ...(dragType === 'phonePool' ? { startDn: '', endDn: '', register: true } : { register: false }),
        cps: 1,
        maxCall: 1,
        concurrencyCall: 1,
        color: INSTANCE_COLORS[poolCount % INSTANCE_COLORS.length],
        codecs: [...DEFAULT_CODECS],
      };
    } else if (dragType.startsWith('command-')) {
      const commandName = dragType.replace('command-', '');
      nodeType = 'command';
      nodeData = {
        label: commandName === 'UpdateWANIP' ? UPDATE_WAN_IP_TITLE : commandName,
        command: commandName,
        ...(commandName === 'PlayAudio' ? { builtinAudio: 'hello-ko' } : {}),
      };
    } else if (dragType.startsWith('event-')) {
      const eventName = dragType.replace('event-', '');
      nodeType = 'event';
      nodeData = {
        label: formatEventLabel(eventName),
        event: eventName,
      };
    } else {
      nodeType = dragType;
      nodeData = { label: `${dragType} node` };
    }

    return applyEventTimeoutDefault({
      id: createFlowNodeID(),
      type: nodeType,
      position,
      data: nodeData,
    } as Node);
  };

  const addPoolStarter = (role: PoolRole, position?: XYPosition) => {
    const starter = createPoolStarter(role, position, nodes, locale);
    pendingPlacement.current = null;
    fitStarter.current = !position;
    addElements(starter.nodes, starter.edges);
    setSelectedNode(starter.nodes[0].id);
    closePalette();
  };

  const insertStep = (edge: Edge, type: string) => {
    const step = createNode(type, { x: 0, y: 0 });
    const next = insertBetween(nodes, edges, edge, step);
    pendingPlacement.current = null;
    commitGraph(next.nodes, next.edges, step.id);
    closePalette();
  };

  const addFromPalette = (type: string) => {
    if (readOnly || (nextPicker?.sourceId && !nextSource) || (nextPicker?.edgeId && !insertTarget)) return;
    if (insertion) return insertStep(insertion, type);
    const failure = nextPicker?.failure;
    const anchor = nextSource ? nextNodeAnchor(nextSource, nextPicker?.drop, failure ? design.lanes : undefined) : nextPicker?.drop;
    if (isPoolRole(type)) return addPoolStarter(type, anchor);
    const node = createNode(type, anchor ?? { x: 0, y: 0 });
    pendingPlacement.current = { id: node.id, anchor };
    const branch = nextSource ? [buildBranchEdge({
      source: nextSource.id, target: node.id, sourceHandle: failure ? 'failure' : 'source',
    })] : [];
    addElements([{ ...node, selected: true }], branch);
    if (!nextSource) return closePalette();
    setPalette(null);
    shortcutTargetRef.current?.focus({ preventScroll: true });
  };

  const handleNodesChange: OnNodesChange = (changes) => {
    if (readOnly) return onNodesChange(changes.filter((c) => c.type === 'dimensions' || c.type === 'select'));
    if (!pendingPlacement.current) return onNodesChange(changes);
    const { id, anchor } = pendingPlacement.current;
    const change = changes.find((item) => item.type === 'dimensions' && item.id === id);
    if (change?.type !== 'dimensions' || !change.dimensions) return onNodesChange(changes);

    pendingPlacement.current = null;
    const bounds = shortcutTargetRef.current!.getBoundingClientRect();
    const center = screenToFlowPosition({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 });
    const zoom = getZoom();
    const { position, panTo } = findInsertionPosition(
      nodes,
      id,
      change.dimensions,
      center,
      (bounds.width - (anchor ? 120 : 32)) / zoom,
      (bounds.height - 140) / zoom,
      anchor,
    );
    onNodesChange([...changes, { id, type: 'position', position }]);
    if (panTo) void setCenter(panTo.x, panTo.y, { zoom });
  };

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    if (readOnly) return;
    const type = event.dataTransfer.getData('application/reactflow');
    if (!type) return;
    if (event.target instanceof Element && (type.startsWith('command-') || type.startsWith('event-'))) {
      const id = event.target.closest('.react-flow__edge')?.getAttribute('data-id');
      const edge = id && edges.find(link => link.id === id);
      if (edge) return insertStep(edge, type);
    }
    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    if (isPoolRole(type)) return addPoolStarter(type, position);
    addNode(createNode(type, position));
    setPalette(null);
  };

  const onDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  };

  const onNodeClick = (event: React.MouseEvent, node: Node) => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey) selectNode(node.id);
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

    if (!availableSource(connection.source, connection.sourceHandle === 'failure')) return false;
    if (incomingEdgesByTarget.has(connection.target)) return false;

    // Prevent cycles using DFS
    if (wouldCreateCycle(nodes, edges, { source: connection.source, target: connection.target })) {
      return false;
    }

    return true;
  };

  const saveCurrent = async () => {
    if (!currentScenarioId) {
      toast.error(copy.noScenarioSelected);
      return false;
    }
    try {
      await saveNow({ force: true });
      return true;
    } catch (error) {
      toast.error(formatMessage(copy.errors.saveFailed, { error: String(error) }));
      return false;
    }
  };

  const canRunCurrentScenario = isCurrentScenarioRunning || (!readOnly && status !== 'running');

  const validateForRun = () => validateAndNotify((nodeId) => {
    if (testOpen) setTestScenarioId(null);
    design.focus(nodeId);
  });

  const prepareRun = async () => {
    if (!validateForRun()) return false;
    await saveNow({ force: true });
    reset({ clearInspection: false });
    return true;
  };

  const openTests = async (scenarioId: string) => {
    if (!hasTemplates) {
      setTestScenarioId(scenarioId);
      return;
    }
    if (!validateForRun() || !(await saveCurrent())) return;
    try {
      await router.navigate({ to: '/flow/soak', search: { scenarioId } });
    } catch (error) {
      toast.error(formatMessage(messages.appSidebar.navigateFailed, { error: String(error) }));
    }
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

    if (hasTemplates || needsOperator) return openTests(currentScenarioId);
    try {
      if (await prepareRun()) {
        setSelectedNode(null);
        await startScenario(currentScenarioId);
      }
    } catch (error) {
      toast.error(formatMessage(copy.errors.startFailed, { error: String(error) }));
    }
  };

  const handleSelectionChange = ({ nodes: selectedNodes }: OnSelectionChangeParams<Node, Edge>) => {
    setSelectedNode(selectedNodes.length === 1 ? selectedNodes[0].id : null);
  };

  const registerChoice = (className: string) =>
    currentScenarioId && registering.length > 0 && (
      <ProfileChip
        className={className}
        scenarioId={currentScenarioId}
        enabled={registering.some(({ data }) => data.registerAuth === true)}
        onEnabledChange={isCurrentScenarioRunning ? undefined : setRegisterAuth}
      />
    );

  const testWorkspace = canOpenTests && currentScenarioId && (
    <ScenarioTestWorkspace
      key={`${currentScenarioId}:${testRunId ?? ''}`}
      open={testOpen}
      scenarioId={currentScenarioId}
      initialRunId={testRunId}
      defaultExpectations={defaultExpectations}
      listRuns={listScenarioTestRuns}
      scenarioName={scenarioName || currentScenarioId}
      loadProfile={loadProfile}
      roleGroups={roleGroups}
      onUpdatePool={updateNodeData}
      engineRunning={status === 'running'}
      canStop={isCurrentScenarioRunning}
      registerChoice={registerChoice('mr-auto')}
      onPrepareSchedule={needsOperator ? undefined : async () => {
        if (!validateForRun()) return;
        const flow = toFlowJSON();
        await saveNow({ force: true });
        return flow;
      }}
      onRun={async (expectations, gate, runId) => {
        if (await prepareRun()) return runScenarioTest(currentScenarioId, expectations, gate, runId);
      }}
      onStop={stopScenario}
      onExport={saveScenarioTestReport}
      onExportBundle={async (expectations, gate) => {
        if (!validateForRun()) return '';
        await saveNow({ force: true });
        return SaveScenarioCIBundle(currentScenarioId, expectations, gate);
      }}
      onBack={() => {
        setTestScenarioId(null);
        requestAnimationFrame(() => testTriggerRef.current?.focus());
      }}
    />
  );

  const canvas = (
    <div
      id="xyflow"
      hidden={workspaceVisible}
      ref={shortcutTargetRef}
      tabIndex={0}
      className="operator-surface relative flex h-full flex-col focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      onDoubleClick={(event) => {
        if (event.target instanceof Element && event.target.classList.contains('react-flow__pane'))
          openAt({ x: event.clientX, y: event.clientY });
      }}
      onMouseDownCapture={(event) => {
        if (!event.currentTarget.contains(event.target as HTMLElement)) return;
        if (!(event.target as HTMLElement).closest('input,textarea,select,button,[contenteditable],.nopan,[role=dialog]'))
          shortcutTargetRef.current?.focus({ preventScroll: true });
      }}
      onKeyDown={(event) => {
        if (paletteOpen && event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          closePalette();
        } else if (nextPicker && palettePanel.current?.contains(event.target as HTMLElement)) {
          event.stopPropagation();
        }
      }}
    >
      <CanvasModeProvider
        value={{ readOnly, zoom, onInsert: (edgeId, point) => openAt(point, edgeId), onNodeAction: design.action }}
      >
        <ReactFlow
          className="min-h-0 flex-1"
          nodes={design.displayNodes}
          edges={design.displayEdges}
          zoomOnDoubleClick={false}
          panActivationKeyCode="Space"
          deleteKeyCode={null}
          onNodeContextMenu={design.context}
          onMoveEnd={(_, view) => {
            if (
              currentScenarioId &&
              fittedScenario.current === currentScenarioId &&
              !testOpen &&
              currentScenarioId === loadedScenarioId
            )
              saveViewport(currentScenarioId, view);
          }}
          onNodesChange={handleNodesChange}
          onEdgesChange={readOnly ? undefined : onEdgesChange}
          onConnect={readOnly ? undefined : onConnect}
          onConnectEnd={onConnectEnd}
          onEdgeDoubleClick={(event, edge) => openAt({ x: event.clientX, y: event.clientY }, edge.id)}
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
          connectionLineType={ConnectionLineType.SmoothStep}
          connectOnClick={false}
          connectionRadius={28}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          edgesReconnectable={false}
          defaultEdgeOptions={branchEdgeOptions}
          minZoom={0.1}
        >
          <FlowLanes
            lanes={design.lanes}
            collapsed={design.collapsed}
            progress={progress}
            onFocus={design.focus}
            onToggle={design.toggle}
            onMove={design.move}
            onRename={(id, editorLane) => updateNodeData(id, { editorLane: editorLane || undefined })}
            readOnly={readOnly}
          />
          <HelperLines horizontal={horizontalLine} vertical={verticalLine} />
          {selectedSource && (
            <NodeToolbar nodeId={selectedSource.id} position={Position.Right} offset={16}>
              <Button
                ref={nextTrigger}
                type="button"
                size="icon-sm"
                variant="outline"
                title={messages.nextNode.add}
                aria-label={messages.nextNode.add}
                aria-haspopup="dialog"
                aria-expanded={!nextPicker?.failure && nextSource?.id === selectedSource.id}
                aria-controls={!nextPicker?.failure && nextSource?.id === selectedSource.id ? 'flow-components' : undefined}
                className="nodrag nopan size-7 rounded-full border-primary/40 text-[var(--accent-text)] shadow-sm hover:border-primary hover:bg-accent"
                onClick={(event) => {
                  if (!nextPicker?.failure && nextSource?.id === selectedSource.id) return closePalette();
                  const rect = event.currentTarget.getBoundingClientRect();
                  openNext(selectedSource.id, { x: rect.right, y: rect.top + rect.height / 2 });
                }}
              >
                <Plus aria-hidden="true" />
              </Button>
            </NodeToolbar>
          )}
          {failureSource && (
            <NodeToolbar nodeId={failureSource.id} position={Position.Bottom} offset={10}>
              <Button
                ref={failureTrigger}
                className="nodrag nopan h-7 gap-1 rounded-full border-[var(--flow-failure-border)] bg-card px-2.5 text-xs text-destructive shadow-sm hover:bg-[var(--flow-failure-bg)] hover:text-destructive"
                type="button"
                size="sm"
                variant="outline"
                aria-haspopup="dialog"
                aria-expanded={!!nextPicker?.failure && nextSource?.id === failureSource.id}
                aria-controls={nextPicker?.failure ? 'flow-components' : undefined}
                onClick={(event) => {
                  if (nextPicker?.failure && nextSource?.id === failureSource.id) return closePalette();
                  const rect = event.currentTarget.getBoundingClientRect();
                  openNext(failureSource.id, { x: rect.right, y: rect.top }, false, true);
                }}
              >
                <CornerDownRight aria-hidden="true" />
                {failureLabel}
              </Button>
            </NodeToolbar>
          )}
          {currentScenarioId && nodes.length > 0 && (
            <CanvasNavigation
              scenarioId={currentScenarioId}
              nodes={nodes}
              edges={edges}
              onFocus={design.focus}
              onArrange={design.arrange}
              onPreview={() => setPreview(true)}
              readOnly={readOnly}
              errors={validationErrors}
            />
          )}
        </ReactFlow>
        {design.overlay}
      </CanvasModeProvider>
      {preview && currentScenarioId && (
        <SipPlan
          nodes={active.nodes}
          edges={active.edges}
          scenarioId={currentScenarioId}
          onClose={() => setPreview(false)}
        />
      )}
      {showStartOptions && (
        <div className="pointer-events-none absolute inset-x-3 top-4 bottom-20 flex items-center justify-center">
          <div className="scenario-glass pointer-events-auto max-h-full w-full max-w-[31rem] overflow-y-auto rounded-2xl p-5 text-center">
            <h2 className="text-base font-semibold tracking-tight">{copy.chooseStart}</h2>
            <div className="mt-4 grid gap-2.5 @min-[28rem]:grid-cols-2">
              {[
                ...poolStarterOptions(messages.poolRole),
                { type: 'phonePool', label: `${START_POOL_TITLE} · ${messages.poolRole.custom}`, detail: messages.poolRole.customPool, icon: Gauge },
                { type: 'trunkPool', label: TRUNK_POOL_TITLE, detail: copy.trunkStart, icon: Gauge },
                { type: 'phone', label: PHONE_NODE_TITLE, detail: copy.phoneStart, icon: Smartphone },
                { type: 'trunk', label: TRUNK_NODE_TITLE, detail: copy.trunkStart, icon: Network },
              ].map(({ type, label, detail, icon: Icon }) => (
                <Button
                  key={type}
                  type="button"
                  variant="ghost"
                  size="custom"
                  aria-label={label}
                  aria-description={detail}
                  onClick={() => addFromPalette(type)}
                  className="flex cursor-pointer items-center justify-start gap-3 rounded-xl border bg-card p-3 text-left font-normal whitespace-normal transition-colors hover:border-primary/50 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Icon className="size-5 shrink-0 text-[var(--flow-phone-ink)]" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">{label}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>
                  </span>
                </Button>
              ))}
            </div>
            <p className="mt-3 text-xs leading-5 text-pretty text-muted-foreground">{copy.poolStart}</p>
          </div>
        </div>
      )}
      {nextSource && (
        <div className="absolute inset-0 z-10" aria-hidden="true" onPointerDown={(event) => event.preventDefault()} />
      )}
      {paletteOpen && !readOnly && (
        <div
          key={nextSource?.id ?? 'all'}
          ref={palettePanel}
          id="flow-components"
          role="dialog"
          aria-label={paletteTitle}
          style={
            nextPicker
              ? nextPickerPosition(nextPicker.at)
              : { top: 'auto', bottom: '5.25rem', left: '50%', transform: 'translateX(-50%)' }
          }
          className="flow-dock absolute z-20 flex max-h-[calc(100%-7rem)] w-72 max-w-[calc(100%-1.75rem)] flex-col text-card-foreground motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
        >
          <div className="flex shrink-0 items-center justify-between py-2 pr-2 pl-3.5">
            <h2 className="text-sm font-semibold">{paletteTitle}</h2>
            <Button variant="ghost" size="icon-xs" aria-label={messages.nodePalette.close} onClick={closePalette}>
              <X className="size-4 text-muted-foreground" aria-hidden="true" />
            </Button>
          </div>
          <NodePalette source={nextSource} target={insertTarget} onAdd={addFromPalette} />
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-5 z-10 flex justify-center">
        <div
          role="group"
          aria-label={messages.canvasToolbar.title}
          className="scenario-glass pointer-events-auto flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-full p-1.5 text-card-foreground"
        >
          {!readOnly && (
            <>
              <div className="hidden items-center @min-[20rem]:flex">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="rounded-full"
                  aria-label={undoLabel}
                  title={undoLabel}
                  disabled={!canUndo}
                  onClick={undo}
                  aria-keyshortcuts="Control+z Meta+z"
                >
                  <Undo2 aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="rounded-full"
                  aria-label={redoLabel}
                  title={redoLabel}
                  disabled={!canRedo}
                  onClick={redo}
                  aria-keyshortcuts="Control+Shift+z Meta+Shift+z"
                >
                  <Redo2 aria-hidden />
                </Button>
                <span aria-hidden className="mx-1.5 h-5 w-px bg-border" />
              </div>
              <Button
                ref={paletteTrigger}
                size="icon"
                variant="ghost"
                title={messages.canvasToolbar.add}
                aria-label={messages.canvasToolbar.add}
                aria-expanded={palette === 'all'}
                aria-haspopup="dialog"
                aria-controls={palette === 'all' ? 'flow-components' : undefined}
                onClick={() => setPalette(palette === 'all' ? null : 'all')}
                className="group gap-1.5 rounded-full text-[13px] aria-expanded:bg-accent aria-expanded:text-[var(--accent-text)] @min-[26rem]:w-auto @min-[26rem]:px-3"
              >
                <Plus aria-hidden="true" className="size-[18px] group-aria-expanded:rotate-45" />
                <span className="hidden @min-[26rem]:inline">{messages.canvasToolbar.add}</span>
              </Button>
              {currentScenarioId && (
                <Button
                  ref={testTriggerRef}
                  onClick={() => void openTests(currentScenarioId)}
                  variant="ghost"
                  size="icon"
                  className="gap-1.5 rounded-full text-[13px] @min-[30rem]:w-auto @min-[30rem]:px-3"
                  title={messages.scenarioTest.title}
                  aria-label={messages.scenarioTest.title}
                >
                  <FlaskConical aria-hidden="true" />
                  <span className="hidden @min-[30rem]:inline">{messages.scenarioTest.title}</span>
                </Button>
              )}
              <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
            </>
          )}
          {monitoring && (
            <Button className="rounded-full" variant="ghost" size="sm" onClick={() => setWatchFlow(false)}>
              <FlaskConical aria-hidden />
              {messages.scenarioTest.title}
            </Button>
          )}
          {isCurrentScenarioRunning && <CanvasTraffic />}
          {isCurrentScenarioRunning && (
            <Button
              variant="ghost"
              size="sm"
              className="rounded-full text-[var(--accent-text)]"
              onClick={() => showExecutionTimeline()}
            >
              <Activity aria-hidden />
              {messages.monitor.ladder}
            </Button>
          )}
          {registerChoice('max-w-48 shrink rounded-full')}
          <CanvasToolbar
            canSave={!readOnly}
            canRun={canRunCurrentScenario}
            isRunning={isCurrentScenarioRunning}
            onSave={async () => {
              if (await saveCurrent()) toast.success(copy.saveSuccess);
            }}
            onRunToggle={() => {
              void handleRunToggle();
            }}
            saveStatus={saveStatus}
          />
        </div>
      </div>
    </div>
  );

  return (
    <>
      {canvas}
      <div className="flex h-full min-h-0 flex-col" hidden={!workspaceVisible}>
        <div className="min-h-0 flex-1">{testWorkspace}</div>
        {testOpen && isCurrentScenarioRunning && (
          <div className="flex shrink-0 justify-center border-t bg-card py-1.5">
            <Button
              className="rounded-full text-[var(--accent-text)]"
              variant="ghost"
              size="sm"
              onClick={() => {
                setWatchFlow(true);
                requestAnimationFrame(() => shortcutTargetRef.current?.focus({ preventScroll: true }));
              }}
            >
              <Workflow aria-hidden />
              {locale === 'ko' ? '실시간 흐름 보기' : 'View live flow'}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
