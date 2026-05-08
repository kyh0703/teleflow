import { useShallow } from 'zustand/react/shallow';
import { createStore } from '@/lib/store';
import { Events } from '@wailsio/runtime';
import type {
  ActionLog,
  ActionLogEvent,
  ActionLogSource,
  EdgeAnimationMessage,
  InstanceExecutionState,
  InstanceStateEvent,
  LastRunOutcome,
  LastRunResult,
  NodeExecutionState,
  NodeStateEvent,
  ScenarioCompletedEvent,
  ScenarioExecutionStatus,
  ScenarioFailedEvent,
  ScenarioStartedEvent,
  ScenarioStoppedEvent,
} from '../types/execution';
import { EXECUTION_EVENTS } from '../types/execution';

interface ExecutionStoreState {
  status: ScenarioExecutionStatus;
  activeScenarioId: string | null;
  engineSyncEpoch: number;
  timelinePrimedForRun: boolean;
  nodeStates: Record<string, NodeExecutionState>;
  instanceStates: Record<string, InstanceExecutionState>;
  actionLogs: ActionLog[];
  sipMessages: ActionLog[];
  registerMessages: ActionLog[];
  callMessages: ActionLog[];
  edgeAnimations: EdgeAnimationMessage[];
  scenarioError: string | null;
  lastRunResult: LastRunResult | null;
}

interface ExecutionStoreActions {
  startListening: () => void;
  stopListening: () => void;
  syncEngineRunningState: (
    running: boolean,
    scenarioId: string | null,
    observedEpoch?: number,
    options?: { recordLastResult?: boolean; clearInspection?: boolean }
  ) => void;
  updateNodeState: (event: NodeStateEvent) => void;
  updateInstanceState: (event: InstanceStateEvent) => void;
  addActionLog: (event: ActionLogEvent) => void;
  syncEdgeAnimations: (animations: EdgeAnimationMessage[]) => void;
  reset: (options?: { clearInspection?: boolean }) => void;
  getNodeStatus: (nodeId: string) => NodeExecutionState | undefined;
  isRunning: () => boolean;
}

type ExecutionStore = ExecutionStoreState & {
  actions: ExecutionStoreActions;
};

const MAX_ACTION_LOGS = 500;

type RuntimeEvent<T> = {
  data: T;
};

function runtimeData<T>(event: RuntimeEvent<T> | T): T {
  if (event && typeof event === 'object' && 'data' in event) {
    return (event as RuntimeEvent<T>).data;
  }
  return event as T;
}

type TimelineClassifiableLog =
  | Pick<ActionLog, 'sipMessage' | 'callId' | 'message'>
  | Pick<ActionLogEvent, 'sipMessage' | 'callId' | 'message'>;

function getSipMethod(log: TimelineClassifiableLog): string {
  const explicitMethod = log.sipMessage?.method?.trim().toUpperCase();
  if (explicitMethod) {
    return explicitMethod;
  }

  const messageMatch = log.message.match(/\b(?:sent|received|recv)\s+([A-Z]+)\b/i);
  return messageMatch?.[1]?.trim().toUpperCase() || '';
}

function getSipCallId(log: TimelineClassifiableLog): string {
  return (log.sipMessage?.callId || log.callId || '').trim();
}

function timelineMessageMatchesCallId(log: ActionLog, callId: string): boolean {
  return getSipCallId(log) === callId;
}

function isRegisterTimelineMessage(log: TimelineClassifiableLog, state: ExecutionStoreState): boolean {
  const method = getSipMethod(log);
  if (method) {
    return method === 'REGISTER';
  }

  const callId = getSipCallId(log);
  if (!callId) {
    return false;
  }

  return state.registerMessages.some((message) => timelineMessageMatchesCallId(message, callId));
}

function promoteMatchingCallMessagesToRegister(state: ExecutionStoreState, registerLog: ActionLog) {
  const callId = getSipCallId(registerLog);
  if (!callId) {
    return;
  }

  const promoted: ActionLog[] = [];
  state.callMessages = state.callMessages.filter((message) => {
    if (!timelineMessageMatchesCallId(message, callId)) {
      return true;
    }
    promoted.push(message);
    return false;
  });

  promoted.forEach((message) => pushBoundedLog(state.registerMessages, message));
}

function resolveLogSource(event: ActionLogEvent): ActionLogSource {
  if (event.sipMessage) {
    if (!event.source || event.source === 'library') {
      return 'sip';
    }
  }

  if (event.source) {
    return event.source;
  }

  if (event.nodeId) {
    return 'action';
  }

  return 'backend';
}

function cloneNodeStates(
  nodeStates: Record<string, NodeExecutionState>
): Record<string, NodeExecutionState> {
  return Object.fromEntries(
    Object.entries(nodeStates).map(([nodeId, nodeState]) => [nodeId, { ...nodeState }])
  );
}

function cloneInstanceStates(
  instanceStates: Record<string, InstanceExecutionState>
): Record<string, InstanceExecutionState> {
  return Object.fromEntries(
    Object.entries(instanceStates).map(([instanceId, instanceState]) => [
      instanceId,
      { ...instanceState },
    ])
  );
}

function findLatestFailedNodeId(nodeStates: Record<string, NodeExecutionState>): string | undefined {
  return Object.values(nodeStates)
    .filter((nodeState) => nodeState.status === 'failed')
    .sort((left, right) => {
      const rightTime = right.completedAt ?? right.startedAt ?? -1;
      const leftTime = left.completedAt ?? left.startedAt ?? -1;
      return rightTime - leftTime;
    })[0]?.nodeId;
}

function inferOutcomeFromCurrentState(state: ExecutionStoreState): LastRunOutcome {
  if (state.scenarioError || findLatestFailedNodeId(state.nodeStates)) {
    return 'failed';
  }

  return 'completed';
}

function settleRunningStatesAsCompleted(state: ExecutionStoreState, finishedAt: number) {
  Object.values(state.nodeStates).forEach((nodeState) => {
    if (nodeState.status !== 'running') {
      return;
    }

    nodeState.status = 'completed';
    nodeState.completedAt = nodeState.completedAt ?? finishedAt;
  });

  Object.values(state.instanceStates).forEach((instanceState) => {
    if (instanceState.status !== 'running') {
      return;
    }

    instanceState.status = 'completed';
    instanceState.completedAt = instanceState.completedAt ?? finishedAt;
  });
}

function snapshotRunResult(
  state: ExecutionStoreState,
  outcome: LastRunOutcome,
  scenarioId: string | null,
  finishedAt: number,
  failureReason?: string
) {
  state.lastRunResult = {
    outcome,
    scenarioId,
    finishedAt,
    failedNodeId: outcome === 'failed' ? findLatestFailedNodeId(state.nodeStates) : undefined,
    failureReason: outcome === 'failed' ? failureReason || state.scenarioError || undefined : undefined,
    nodeStates: cloneNodeStates(state.nodeStates),
    instanceStates: cloneInstanceStates(state.instanceStates),
  };
}

function resetExecutionVisualState(
  state: ExecutionStoreState,
  options: { clearInspection?: boolean } = {}
) {
  state.status = 'idle';
  state.activeScenarioId = null;
  state.engineSyncEpoch += 1;
  state.timelinePrimedForRun = false;
  state.edgeAnimations = [];
  state.scenarioError = null;

  if (options.clearInspection) {
    state.nodeStates = {};
    state.instanceStates = {};
    state.lastRunResult = null;
  }
}

function resetTimelineState(state: ExecutionStoreState) {
  state.sipMessages = [];
  state.registerMessages = [];
  state.callMessages = [];
}

function prepareTimelineForRun(state: ExecutionStoreState) {
  if (state.timelinePrimedForRun) {
    return;
  }

  resetTimelineState(state);
  state.timelinePrimedForRun = true;
}

function prepareExecutionStateForRun(state: ExecutionStoreState) {
  state.nodeStates = {};
  state.instanceStates = {};
  state.edgeAnimations = [];
  state.scenarioError = null;
  state.lastRunResult = null;
}

function pushBoundedLog(target: ActionLog[], log: ActionLog) {
  target.push(log);
  if (target.length > MAX_ACTION_LOGS) {
    target.splice(0, target.length - MAX_ACTION_LOGS);
  }
}

export const useExecutionStore = createStore<ExecutionStore>(
  (set, get) => ({
    status: 'idle',
    activeScenarioId: null,
    engineSyncEpoch: 0,
    timelinePrimedForRun: false,
    nodeStates: {},
    instanceStates: {},
    actionLogs: [],
    sipMessages: [],
    registerMessages: [],
    callMessages: [],
    edgeAnimations: [],
    scenarioError: null,
    lastRunResult: null,
    actions: {
      startListening: () => {
        Events.On(EXECUTION_EVENTS.NODE_STATE, (event) => {
          get().actions.updateNodeState(runtimeData<NodeStateEvent>(event));
        });

        Events.On(EXECUTION_EVENTS.INSTANCE_STATE, (event) => {
          get().actions.updateInstanceState(runtimeData<InstanceStateEvent>(event));
        });

        Events.On(EXECUTION_EVENTS.ACTION_LOG, (event) => {
          get().actions.addActionLog(runtimeData<ActionLogEvent>(event));
        });

        Events.On(EXECUTION_EVENTS.STARTED, (event) => {
          const data = runtimeData<ScenarioStartedEvent>(event);
          set((state) => {
            prepareTimelineForRun(state);
            prepareExecutionStateForRun(state);
            state.engineSyncEpoch += 1;
            state.status = 'running';
            state.activeScenarioId = data.scenarioId;
          });
        });

        Events.On(EXECUTION_EVENTS.COMPLETED, (event) => {
          const data = runtimeData<ScenarioCompletedEvent>(event);
          set((state) => {
            settleRunningStatesAsCompleted(state, data.timestamp);
            snapshotRunResult(state, 'completed', data.scenarioId, data.timestamp);
            resetExecutionVisualState(state);
          });
        });

        Events.On(EXECUTION_EVENTS.FAILED, (event) => {
          const data = runtimeData<ScenarioFailedEvent>(event);
          set((state) => {
            snapshotRunResult(state, 'failed', state.activeScenarioId, data.timestamp, data.error);
            state.status = 'failed';
            state.activeScenarioId = null;
            state.engineSyncEpoch += 1;
            state.edgeAnimations = [];
            state.scenarioError = data.error;
          });
        });

        Events.On(EXECUTION_EVENTS.STOPPED, (_event) => {
          set((state) => {
            resetExecutionVisualState(state, { clearInspection: true });
          });
        });
      },
      stopListening: () => {
        Events.Off(
          EXECUTION_EVENTS.NODE_STATE,
          EXECUTION_EVENTS.INSTANCE_STATE,
          EXECUTION_EVENTS.ACTION_LOG,
          EXECUTION_EVENTS.STARTED,
          EXECUTION_EVENTS.COMPLETED,
          EXECUTION_EVENTS.FAILED,
          EXECUTION_EVENTS.STOPPED
        );
      },
      syncEngineRunningState: (running, scenarioId, observedEpoch, options) => {
        set((state) => {
          if (observedEpoch !== undefined && observedEpoch !== state.engineSyncEpoch) {
            return;
          }

          if (running) {
            state.status = 'running';
            if (scenarioId) {
              state.activeScenarioId = scenarioId;
            }
            return;
          }

          if (state.status === 'running') {
            const outcome = inferOutcomeFromCurrentState(state);
            const finishedAt = Date.now();
            if (outcome === 'completed') {
              settleRunningStatesAsCompleted(state, finishedAt);
            }
            if (options?.recordLastResult !== false) {
              snapshotRunResult(
                state,
                outcome,
                state.activeScenarioId || scenarioId,
                finishedAt
              );
            }
            resetExecutionVisualState(state, { clearInspection: options?.clearInspection });
          }
        });
      },
      updateNodeState: (event) => {
        set((state) => {
          const existingNode = state.nodeStates[event.nodeId];
          state.nodeStates[event.nodeId] = {
            nodeId: event.nodeId,
            status: event.newState,
            startedAt:
              existingNode?.startedAt ||
              (event.newState === 'running' ? event.timestamp : undefined),
            completedAt:
              event.newState === 'completed' || event.newState === 'failed'
                ? event.timestamp
                : existingNode?.completedAt,
          };
        });
      },
      updateInstanceState: (event) => {
        set((state) => {
          const existingInstance = state.instanceStates[event.instanceId];
          state.instanceStates[event.instanceId] = {
            instanceId: event.instanceId,
            phase: event.phase,
            status: event.newState,
            startedAt:
              existingInstance?.startedAt ||
              (event.newState === 'running' ? event.timestamp : undefined),
            completedAt:
              event.newState === 'completed' || event.newState === 'failed'
                ? event.timestamp
                : existingInstance?.completedAt,
          };
        });
      },
      addActionLog: (event) => {
        set((state) => {
          if (event.sipMessage && state.status === 'idle' && state.activeScenarioId === null) {
            prepareTimelineForRun(state);
          }

          const sipMessage = event.sipMessage
            ? {
                ...event.sipMessage,
                callId: event.sipMessage.callId || event.callId,
              }
            : undefined;

          const newLog: ActionLog = {
            id: `${event.timestamp}-${state.actionLogs.length}`,
            sequence: event.sequence,
            timestamp: event.timestamp,
            nodeId: event.nodeId,
            instanceId: event.instanceId,
            instanceLabel: event.instanceLabel,
            callId: event.callId,
            message: event.message,
            level: event.level,
            source: resolveLogSource(event),
            sipMessage,
          };

          pushBoundedLog(state.actionLogs, newLog);

          if (event.sipMessage) {
            pushBoundedLog(state.sipMessages, newLog);
            if (isRegisterTimelineMessage(newLog, state)) {
              promoteMatchingCallMessagesToRegister(state, newLog);
              pushBoundedLog(state.registerMessages, newLog);
            } else {
              pushBoundedLog(state.callMessages, newLog);
            }
          }
        });
      },
      syncEdgeAnimations: (animations) => {
        set((state) => {
          state.edgeAnimations = animations;
        });
      },
      reset: (options) => {
        set((state) => {
          resetExecutionVisualState(state, { clearInspection: options?.clearInspection ?? true });
          state.actionLogs = [];
          resetTimelineState(state);
        });
      },
      getNodeStatus: (nodeId) => get().nodeStates[nodeId],
      isRunning: () => get().status === 'running',
    },
  }),
  {
    name: 'execution-store',
  }
);

export const useExecutionStatus = () =>
  useExecutionStore((state) => state.status);

export const useExecutionActiveScenarioId = () =>
  useExecutionStore((state) => state.activeScenarioId);

export const useExecutionActionLogs = () =>
  useExecutionStore((state) => state.actionLogs);

export const useExecutionSipMessages = () =>
  useExecutionStore((state) => state.sipMessages);

export const useExecutionRegisterMessages = () =>
  useExecutionStore((state) => state.registerMessages);

export const useExecutionCallMessages = () =>
  useExecutionStore((state) => state.callMessages);

export const useExecutionScenarioError = () =>
  useExecutionStore((state) => state.scenarioError);

export const useExecutionLastRunResult = () =>
  useExecutionStore((state) => state.lastRunResult);

export const useExecutionNodeState = (nodeId: string) =>
  useExecutionStore((state) => state.nodeStates[nodeId]);

export const useExecutionNodeStates = () =>
  useExecutionStore((state) => state.nodeStates);

export const useExecutionInstanceState = (instanceId: string) =>
  useExecutionStore((state) => state.instanceStates[instanceId]);

export const useExecutionInstanceStates = () =>
  useExecutionStore((state) => state.instanceStates);

export const useExecutionEdgeAnimations = (edgeId: string) =>
  useExecutionStore(
    useShallow((state) => state.edgeAnimations.filter((animation) => animation.edgeId === edgeId))
  );

export const useExecutionActions = () =>
  useExecutionStore((state) => state.actions);
