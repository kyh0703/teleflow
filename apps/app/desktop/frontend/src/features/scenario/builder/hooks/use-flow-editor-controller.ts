import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  addEdge,
  useEdgesState,
  useNodesState,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type OnConnect,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react';
import { toast } from 'sonner';
import { LoadScenario } from '../../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding';
import { useScenarioApi } from '../../hooks/use-scenario-api';
import { useUndoRedo, type FlowSnapshot } from '../hooks/use-undo-redo';
import { stripStoredSipInstanceIds } from '../lib/instance-assignment';
import { applyEventTimeoutDefaults } from '../lib/event-defaults';
import { normalizeLocalEndpointNodes } from '../lib/local-endpoint';
import { snapshotPbxStartNode } from '../lib/pbx-snapshot';
import { withRegisterAuth } from '../lib/register-auth';
import { normalizeRoleTemplates } from '../lib/role-template';
import type { ValidationError } from '../lib/validation';
import { getHelperLines } from '../lib/helper-line';
import { buildFlowEdgeID } from '../lib/flow-ids';
import { buildScenarioLoadErrorDetails } from '../lib/scenario-load-error';
import { buildBranchEdge } from '../lib/flow-connection';
import { getPoolRole, isWebSocketServer, normalizeStartSourceNodeType } from '../types/scenario';
import { activeGraph } from '../lib/active-graph';
import {
  useScenarioActions,
  useScenarioIsDirty,
} from '@/features/scenario/store/scenario-store';
import { useAppSettingsStore, usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';

export interface FlowEditorActions {
  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  addNode: (node: Node) => void;
  addElements: (nodes: Node[], edges: Edge[]) => void;
  commitGraph: (nodes: Node[], edges: Edge[], selection?: string | null) => void;
  removeNode: (nodeId: string) => void;
  removeEdge: (edgeId: string) => void;
  removeSelectedElements: () => void;
  updateNodeData: (nodeId: string, data: Partial<any>) => void;
  setRegisterAuth: (enabled: boolean) => void;
  setSelectedNode: (nodeId: string | null) => void;
  setDirty: (dirty: boolean) => void;
  saveNow: (options?: { force?: boolean }) => Promise<void>;
  setValidationErrors: (errors: ValidationError[]) => void;
  clearValidationErrors: () => void;
  toFlowJSON: () => string;
  loadFromJSON: (json: string) => void;
  clearCanvas: () => void;
  undo: () => void;
  redo: () => void;
}

export interface FlowEditorContextValue {
  loadedScenarioId: string | null;
  nodes: Node[];
  edges: Edge[];
  selectedNodeId: string | null;
  validationErrors: ValidationError[];
  horizontalLine?: number;
  verticalLine?: number;
  canUndo: boolean;
  canRedo: boolean;
  actions: FlowEditorActions;
}

const AUTOSAVE_DEBOUNCE_MS = 2000;

async function copyScenarioLoadDiagnostics(diagnostics: string): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    toast.error('Unable to copy diagnostics', {
      description: 'Clipboard access is not available in this environment.',
    });
    return;
  }

  try {
    await navigator.clipboard.writeText(diagnostics);
    toast.success('Scenario diagnostics copied');
  } catch (error) {
    console.error('Failed to copy scenario load diagnostics:', error);
    toast.error('Unable to copy diagnostics', {
      description: 'Clipboard permission was denied or unavailable.',
    });
  }
}

function stripNodeDragHandle<T extends Node>(nodes: T[]): T[] {
  return nodes.map((node) => ({
    ...node,
    dragHandle: undefined,
  }));
}

function isPersistentNodeChange(change: NodeChange) {
  return change.type !== 'select' && change.type !== 'position' && change.type !== 'dimensions';
}

function isPersistentEdgeChange(change: EdgeChange) {
  return change.type !== 'select';
}

function parseFlowJSON(json: string): FlowSnapshot {
  if (!json || json === '{}') {
    return { nodes: [], edges: [] };
  }

  const parsed = JSON.parse(json) as { nodes?: Node[]; edges?: Edge[] };

  const normalizeLoadedNodeTypes = <T extends Node>(nodes: T[]): T[] =>
    nodes.map((node) => {
      const normalizedType = normalizeStartSourceNodeType(node.type);
      return normalizedType && normalizedType !== node.type
        ? ({ ...node, type: normalizedType } as T)
        : node;
    });

  return {
    nodes: Array.isArray(parsed.nodes)
      ? normalizeLoadedNodeTypes(normalizeLocalEndpointNodes(
          stripNodeDragHandle(applyEventTimeoutDefaults(stripStoredSipInstanceIds(parsed.nodes)))
        ))
      : [],
    edges: Array.isArray(parsed.edges)
      ? parsed.edges.map((edge) => ({
          ...edge,
          id: buildFlowEdgeID(edge.source, edge.target),
        }))
      : [],
  };
}

export function useFlowEditorController(): FlowEditorContextValue {
  const {
    scenarioId: currentScenarioId,
    scenarioName: currentScenarioName,
  } = useCurrentFlowScenario();
  const isDirty = useScenarioIsDirty();
  const { saveScenario } = useScenarioApi();
  const pbxInstances = usePbxInstances();
  const { setDirty, setSaveStatus } = useScenarioActions();

  const [loadedScenarioId, setLoadedScenarioId] = useState<string | null>(null);
  const [draftNodes, setNodes, onNodesStateChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesStateChange] = useEdgesState<Edge>([]);
  const nodes = useMemo(() => normalizeRoleTemplates(draftNodes, edges), [draftNodes, edges]);
  if (nodes !== draftNodes) setNodes(nodes);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<ValidationError[]>([]);
  const [horizontalLine, setHorizontalLine] = useState<number | undefined>(undefined);
  const [verticalLine, setVerticalLine] = useState<number | undefined>(undefined);

  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const selectedNodeIdRef = useRef(selectedNodeId);
  const currentScenarioNameRef = useRef(currentScenarioName);
  const editVersion = useRef(0);
  const setCurrentScenarioDirty = useCallback(
    (dirty: boolean) => {
      editVersion.current++;
      setDirty(currentScenarioId, dirty);
    },
    [currentScenarioId, setDirty]
  );
  const { canUndo, canRedo, pushHistory, resetHistory, undo, redo } = useUndoRedo({
    nodesRef,
    edgesRef,
    setNodes,
    setEdges,
    setSelectedNodeId,
    setDirty: setCurrentScenarioDirty,
  });

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  useEffect(() => {
    selectedNodeIdRef.current = selectedNodeId;
  }, [selectedNodeId]);

  useEffect(() => {
    currentScenarioNameRef.current = currentScenarioName;
  }, [currentScenarioName]);

  const resetTransientState = useCallback(() => {
    setSelectedNodeId(null);
    setValidationErrors([]);
    resetHistory();
    setHorizontalLine(undefined);
    setVerticalLine(undefined);
  }, [resetHistory]);

  const clearCanvas = useCallback(() => {
    setLoadedScenarioId(null);
    setNodes([]);
    setEdges([]);
    resetTransientState();
  }, [resetTransientState, setEdges, setNodes]);

  const loadFlowSnapshot = useCallback(
    (snapshot: FlowSnapshot) => {
      setLoadedScenarioId(currentScenarioId);
      setNodes(snapshot.nodes);
      setEdges(snapshot.edges);
      resetTransientState();
      setCurrentScenarioDirty(false);
      setSaveStatus(currentScenarioId, 'saved');
    },
    [
      currentScenarioId,
      resetTransientState,
      setCurrentScenarioDirty,
      setEdges,
      setNodes,
      setSaveStatus,
    ]
  );

  const toFlowJSON = useCallback(() => {
    const nodesWithPbxSnapshot = applyEventTimeoutDefaults(stripStoredSipInstanceIds(nodesRef.current))
      .map((node) => snapshotPbxStartNode(node, pbxInstances));

    return JSON.stringify({
      nodes: stripNodeDragHandle(nodesWithPbxSnapshot),
      edges: edgesRef.current,
    });
  }, [pbxInstances]);

  const loadFromJSON = useCallback(
    (json: string) => {
      try {
        loadFlowSnapshot(parseFlowJSON(json));
      } catch (error) {
        console.error('Failed to parse flow JSON:', error);
        throw error;
      }
    },
    [loadFlowSnapshot]
  );

  const saveNow = useCallback(async (options: { force?: boolean } = {}) => {
    if (!currentScenarioId || (!isDirty && !options.force)) {
      return;
    }

    if (currentScenarioId !== loadedScenarioId) throw new Error('Scenario is not loaded.');
    const version = editVersion.current;
    try {
      setSaveStatus(currentScenarioId, 'saving');
      await saveScenario(currentScenarioId, toFlowJSON());
      if (version === editVersion.current) setSaveStatus(currentScenarioId, 'saved');
    } catch (error) {
      if (version === editVersion.current) setSaveStatus(currentScenarioId, 'modified');
      throw error;
    }
  }, [currentScenarioId, loadedScenarioId, isDirty, saveScenario, setSaveStatus, toFlowJSON]);

  useEffect(() => {
    let cancelled = false;

    if (!currentScenarioId) {
      clearCanvas();
      return () => {
        cancelled = true;
      };
    }

    const loadScenario = async () => {
      try {
        const scenario = await LoadScenario(currentScenarioId);

        if (cancelled) {
          return;
        }

        if (!scenario) {
          throw new Error('Scenario load returned no scenario.');
        }

        loadFlowSnapshot(parseFlowJSON(scenario.flow_data));
      } catch (error) {
        if (cancelled) {
          return;
        }

        const loadError = buildScenarioLoadErrorDetails(error, {
          scenarioId: currentScenarioId,
          scenarioName: currentScenarioNameRef.current,
        });

        console.error('Failed to load scenario:', error);
        toast.error(loadError.title, {
          description: loadError.description,
          action: {
            label: 'Copy diagnostics',
            onClick: () => {
              void copyScenarioLoadDiagnostics(loadError.diagnostics);
            },
          },
        });
      }
    };

    void loadScenario();

    return () => {
      cancelled = true;
    };
  }, [clearCanvas, currentScenarioId, loadFlowSnapshot]);

  useEffect(() => {
    if (!currentScenarioId || !isDirty) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void saveNow().catch(() => toast.error(() => useAppSettingsStore.getState().locale === 'ko'
        ? '자동 저장에 실패했습니다. 다시 저장하세요.'
        : 'Autosave failed. Save your changes again.'));
    }, AUTOSAVE_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [currentScenarioId, edges, isDirty, nodes, saveNow]);

  const actions = useMemo<FlowEditorActions>(
    () => ({
      onNodesChange: (changes) => {
        const hasPersistentChange = changes.some(isPersistentNodeChange);
        const hasStructuralChange = changes.some(isPersistentNodeChange);

        if (hasStructuralChange) {
          pushHistory();
        }

        setHorizontalLine(undefined);
        setVerticalLine(undefined);

        if (
          changes.length === 1 &&
          changes[0].type === 'position' &&
          changes[0].dragging &&
          changes[0].position
        ) {
          const helperLines = getHelperLines(changes[0], nodesRef.current);
          changes[0].position.x = helperLines.snapPosition.x ?? changes[0].position.x;
          changes[0].position.y = helperLines.snapPosition.y ?? changes[0].position.y;
          setHorizontalLine(helperLines.horizontal);
          setVerticalLine(helperLines.vertical);
        }

        onNodesStateChange(changes);

        if (hasPersistentChange) {
          setCurrentScenarioDirty(true);
        }
      },
      onEdgesChange: (changes) => {
        const hasPersistentChange = changes.some(isPersistentEdgeChange);
        const hasStructuralChange = changes.some(isPersistentEdgeChange);

        if (hasStructuralChange) {
          pushHistory();
        }

        onEdgesStateChange(changes);

        if (hasPersistentChange) {
          setCurrentScenarioDirty(true);
        }
      },
      onConnect: (connection) => {
        const newEdge = buildBranchEdge(connection);

        pushHistory();

        setEdges((currentEdges) => addEdge(newEdge, currentEdges));
        setCurrentScenarioDirty(true);
      },
      addNode: (node) => {
        pushHistory();
        setNodes((currentNodes) => [...currentNodes, node]);
        setCurrentScenarioDirty(true);
      },
      commitGraph: (nextNodes, nextEdges, selection) => {
        if (nextNodes === nodesRef.current && nextEdges === edgesRef.current) return;
        pushHistory();
        setNodes(nextNodes);
        setEdges(nextEdges);
        if (selection !== undefined) setSelectedNodeId(selection);
        setCurrentScenarioDirty(true);
      },
      addElements: (nextNodes, nextEdges) => {
        if (nextNodes.length === 0 && nextEdges.length === 0) {
          return;
        }

        pushHistory();

        setNodes((currentNodes) => [
          ...currentNodes.map((node) => ({ ...node, selected: false })),
          ...nextNodes,
        ]);
        setEdges((currentEdges) => [
          ...currentEdges.map((edge) => ({ ...edge, selected: false })),
          ...nextEdges,
        ]);
        setSelectedNodeId(nextNodes.length === 1 ? nextNodes[0].id : null);
        setCurrentScenarioDirty(true);
      },
      removeNode: (nodeId) => {
        const targetNode = nodesRef.current.find((node) => node.id === nodeId);

        if (!targetNode) {
          return;
        }

        const connectedEdgeIds = new Set(
          edgesRef.current
            .filter((edge) => edge.source === nodeId || edge.target === nodeId)
            .map((edge) => edge.id)
        );

        pushHistory();

        setNodes((currentNodes) => currentNodes.filter((node) => node.id !== nodeId));
        setEdges((currentEdges) =>
          currentEdges.filter((edge) => !connectedEdgeIds.has(edge.id))
        );
        setSelectedNodeId((currentSelectedNodeId) =>
          currentSelectedNodeId === nodeId ? null : currentSelectedNodeId
        );
        setCurrentScenarioDirty(true);
      },
      removeEdge: (edgeId) => {
        const targetEdge = edgesRef.current.find((edge) => edge.id === edgeId);

        if (!targetEdge) {
          return;
        }

        pushHistory();
        setEdges((currentEdges) => currentEdges.filter((edge) => edge.id !== edgeId));
        setCurrentScenarioDirty(true);
      },
      removeSelectedElements: () => {
        const selectedNodeIds = new Set(
          nodesRef.current.filter((node) => node.selected).map((node) => node.id)
        );

        if (selectedNodeIdRef.current) {
          selectedNodeIds.add(selectedNodeIdRef.current);
        }

        const selectedEdgeIds = new Set(
          edgesRef.current
            .filter(
              (edge) =>
                edge.selected ||
                selectedNodeIds.has(edge.source) ||
                selectedNodeIds.has(edge.target)
            )
            .map((edge) => edge.id)
        );

        if (selectedNodeIds.size === 0 && selectedEdgeIds.size === 0) {
          return;
        }

        pushHistory();

        setNodes((currentNodes) => currentNodes.filter((node) => !selectedNodeIds.has(node.id)));
        setEdges((currentEdges) =>
          currentEdges.filter((edge) => !selectedEdgeIds.has(edge.id))
        );
        setSelectedNodeId(null);
        setCurrentScenarioDirty(true);
      },
      updateNodeData: (nodeId, data) => {
        pushHistory();
        setNodes((currentNodes) => {
          const phone = typeof data.wsPeerDn === 'string' ? currentNodes.find((node) => node.id === nodeId) : undefined;
          const dialId = phone && isWebSocketServer(phone.data)
            ? edgesRef.current.find((edge) => edge.source === nodeId)?.target
            : undefined;
          const poolId = typeof data.number === 'string' &&
            currentNodes.some(node => node.id === nodeId && node.type === 'command' && node.data.command === 'MakeCall')
            ? activeGraph(currentNodes, edgesRef.current).edges.find(edge => edge.target === nodeId)?.source
            : undefined;
          return currentNodes.map((node) => {
            if (node.id === nodeId) return { ...node, data: { ...node.data, ...data } };
            if (node.id === poolId && getPoolRole(node.type, node.data) === 'uac') {
              const { dispatch } = node.data;
              if (dispatch && typeof dispatch === 'object' && 'mode' in dispatch && dispatch.mode === 'external') {
                return { ...node, data: { ...node.data, dispatch: { ...dispatch, target: data.number.trim() } } };
              }
            }
            if (node.id === dialId && node.data.command === 'MakeCall' && node.data.number === phone?.data.wsPeerDn) {
              return { ...node, data: { ...node.data, number: data.wsPeerDn } };
            }
            return node;
          });
        });
        setCurrentScenarioDirty(true);
      },
      setRegisterAuth: (enabled) => {
        const current = nodesRef.current;
        const next = current.map((node) => withRegisterAuth(node, enabled, pbxInstances));
        if (next.every((node, index) => node === current[index])) return;
        pushHistory();
        setNodes(next);
        setCurrentScenarioDirty(true);
      },
      setSelectedNode: (nodeId) => {
        setSelectedNodeId(nodeId);
      },
      setDirty: (dirty) => {
        setCurrentScenarioDirty(dirty);
      },
      saveNow,
      setValidationErrors: (errors) => {
        setValidationErrors(errors);
      },
      clearValidationErrors: () => {
        setValidationErrors([]);
      },
      toFlowJSON,
      loadFromJSON,
      clearCanvas,
      undo,
      redo,
    }),
    [
      clearCanvas,
      currentScenarioId,
      loadFromJSON,
      onEdgesStateChange,
      onNodesStateChange,
      pbxInstances,
      pushHistory,
      redo,
      saveNow,
      setCurrentScenarioDirty,
      setEdges,
      setNodes,
      toFlowJSON,
      undo,
    ]
  );

  return useMemo(
    () => ({
      loadedScenarioId,
      nodes,
      edges,
      selectedNodeId,
      validationErrors,
      horizontalLine,
      verticalLine,
      canUndo,
      canRedo,
      actions,
    }),
    [
      actions,
      canRedo,
      canUndo,
      edges,
      horizontalLine,
      loadedScenarioId,
      nodes,
      selectedNodeId,
      validationErrors,
      verticalLine,
    ]
  );
}
