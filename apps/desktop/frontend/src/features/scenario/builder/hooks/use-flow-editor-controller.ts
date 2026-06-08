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
import { LoadScenario, SaveScenario } from '../../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding';
import { useUndoRedo, type FlowSnapshot } from '../hooks/use-undo-redo';
import { stripStoredSipInstanceIds } from '../lib/instance-assignment';
import { applyEventTimeoutDefaults } from '../lib/event-defaults';
import { normalizeLocalEndpointNodes } from '../lib/local-endpoint';
import type { ValidationError } from '../lib/validation';
import { getHelperLines } from '../lib/helper-line';
import { buildFlowEdgeID } from '../lib/flow-ids';
import { buildScenarioLoadErrorDetails } from '../lib/scenario-load-error';
import type { BranchEdgeData } from '../types/scenario';
import { isStartSourceNodeType, normalizeStartSourceNodeType } from '../types/scenario';
import {
  useScenarioActions,
  useScenarioIsDirty,
} from '@/features/scenario/store/scenario-store';
import {
  usePbxInstances,
  type PbxInstanceSettings,
} from '@/features/settings/store/app-settings-store';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';

export interface FlowEditorActions {
  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  addNode: (node: Node) => void;
  addElements: (nodes: Node[], edges: Edge[]) => void;
  removeNode: (nodeId: string) => void;
  removeEdge: (edgeId: string) => void;
  removeSelectedElements: () => void;
  updateNodeData: (nodeId: string, data: Partial<any>) => void;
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

function getStringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function hasPbxSnapshot(data: Record<string, unknown>): boolean {
  return getStringValue(data.pbxHost) !== '';
}

function isRegisterEnabled(data: Record<string, unknown>): boolean {
  return data.register !== false;
}

function resolveEffectivePbxInstance(
  data: Record<string, unknown>,
  pbxInstances: PbxInstanceSettings[]
): PbxInstanceSettings | null {
  const selectedId = getStringValue(data.pbxInstanceId) || getStringValue(data.serverId);
  const selectedInstance = selectedId
    ? pbxInstances.find((instance) => instance.id === selectedId)
    : undefined;

  if (selectedInstance) {
    return selectedInstance.host.trim() ? selectedInstance : null;
  }

  const configuredInstances = pbxInstances.filter((instance) => instance.host.trim());
  return configuredInstances.length === 1 ? configuredInstances[0] : null;
}

export function useFlowEditorController(): FlowEditorContextValue {
  const {
    scenarioId: currentScenarioId,
    scenarioName: currentScenarioName,
  } = useCurrentFlowScenario();
  const isDirty = useScenarioIsDirty();
  const pbxInstances = usePbxInstances();
  const { setDirty, setSaveStatus } = useScenarioActions();

  const [nodes, setNodes, onNodesStateChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesStateChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<ValidationError[]>([]);
  const [horizontalLine, setHorizontalLine] = useState<number | undefined>(undefined);
  const [verticalLine, setVerticalLine] = useState<number | undefined>(undefined);

  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const selectedNodeIdRef = useRef(selectedNodeId);
  const currentScenarioNameRef = useRef(currentScenarioName);
  const setCurrentScenarioDirty = useCallback(
    (dirty: boolean) => {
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
    setNodes([]);
    setEdges([]);
    resetTransientState();
  }, [resetTransientState, setEdges, setNodes]);

  const loadFlowSnapshot = useCallback(
    (snapshot: FlowSnapshot) => {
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
    const nodesWithPbxSnapshot = applyEventTimeoutDefaults(stripStoredSipInstanceIds(nodesRef.current)).map((node) => {
      if (!isStartSourceNodeType(node.type)) {
        return node;
      }

      const nodeData = { ...node.data } as Record<string, unknown>;
      const pbxInstance = resolveEffectivePbxInstance(nodeData, pbxInstances);

      if (!pbxInstance) {
        if (!hasPbxSnapshot(nodeData)) {
          delete nodeData.pbxHost;
          delete nodeData.pbxPort;
          delete nodeData.pbxTransport;
          delete nodeData.pbxOutboundProxy;
          delete nodeData.registerIntervalSeconds;
        }
        if (!isRegisterEnabled(nodeData)) {
          delete nodeData.registerAuth;
          delete nodeData.authId;
          delete nodeData.authPassword;
        } else if (!nodeData.registerAuth) {
          delete nodeData.authId;
          delete nodeData.authPassword;
        }

        return {
          ...node,
          data: nodeData,
        };
      }

      return {
        ...node,
        data: {
          ...nodeData,
          ...(isRegisterEnabled(nodeData)
            ? nodeData.registerAuth
              ? {}
              : {
                  authId: undefined,
                  authPassword: undefined,
                }
            : {
                registerAuth: undefined,
                authId: undefined,
                authPassword: undefined,
              }),
          pbxInstanceId: pbxInstance.id,
          serverId: pbxInstance.id,
          pbxHost: pbxInstance.host.trim(),
          pbxPort: pbxInstance.port.trim(),
          pbxTransport: pbxInstance.transport,
          registerIntervalSeconds:
            Number.parseInt(pbxInstance.registerInterval || '300', 10) || 300,
        },
      };
    });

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

    try {
      setSaveStatus(currentScenarioId, 'saving');
      await SaveScenario(currentScenarioId, toFlowJSON());
      setCurrentScenarioDirty(false);
      setSaveStatus(currentScenarioId, 'saved');
      console.log('[Manual Save] Saved scenario:', currentScenarioId);
    } catch (error) {
      setSaveStatus(currentScenarioId, 'modified');
      console.error('[Manual Save] Failed:', error);
      throw error;
    }
  }, [currentScenarioId, isDirty, setCurrentScenarioDirty, setSaveStatus, toFlowJSON]);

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
      void saveNow().catch(() => {
        // saveNow already handles UI state + logging
      });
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
        const newEdge = {
          ...connection,
          sourceHandle: 'source',
          id: buildFlowEdgeID(connection.source, connection.target),
          type: 'branch',
          data: { branchType: 'success' } as BranchEdgeData,
        };

        pushHistory();

        setEdges((currentEdges) => addEdge(newEdge, currentEdges));
        setCurrentScenarioDirty(true);
      },
      addNode: (node) => {
        pushHistory();
        setNodes((currentNodes) => [...currentNodes, node]);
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
        setNodes((currentNodes) =>
          currentNodes.map((node) =>
            node.id === nodeId ? { ...node, data: { ...node.data, ...data } } : node
          )
        );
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
      nodes,
      selectedNodeId,
      validationErrors,
      verticalLine,
    ]
  );
}
