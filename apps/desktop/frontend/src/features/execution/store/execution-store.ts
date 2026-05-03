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
}

interface ExecutionStoreActions {
  startListening: () => void;
  stopListening: () => void;
  syncEngineRunningState: (
    running: boolean,
    scenarioId: string | null,
    observedEpoch?: number
  ) => void;
  updateNodeState: (event: NodeStateEvent) => void;
  updateInstanceState: (event: InstanceStateEvent) => void;
  addActionLog: (event: ActionLogEvent) => void;
  syncEdgeAnimations: (animations: EdgeAnimationMessage[]) => void;
  reset: () => void;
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
  | Pick<ActionLog, 'sipMessage' | 'callId'>
  | Pick<ActionLogEvent, 'sipMessage' | 'callId'>;

function getSipMethod(log: TimelineClassifiableLog): string {
  return log.sipMessage?.method?.trim().toUpperCase() || '';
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

function resetExecutionVisualState(state: ExecutionStoreState) {
  state.status = 'idle';
  state.activeScenarioId = null;
  state.engineSyncEpoch += 1;
  state.timelinePrimedForRun = false;
  state.nodeStates = {};
  state.instanceStates = {};
  state.edgeAnimations = [];
  state.scenarioError = null;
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
            state.status = 'running';
            state.activeScenarioId = data.scenarioId;
            state.scenarioError = null;
          });
        });

        Events.On(EXECUTION_EVENTS.COMPLETED, (_event) => {
          set((state) => {
            resetExecutionVisualState(state);
          });
        });

        Events.On(EXECUTION_EVENTS.FAILED, (event) => {
          const data = runtimeData<ScenarioFailedEvent>(event);
          set((state) => {
            state.status = 'failed';
            state.activeScenarioId = null;
            state.edgeAnimations = [];
            state.scenarioError = data.error;
          });
        });

        Events.On(EXECUTION_EVENTS.STOPPED, (_event) => {
          set((state) => {
            resetExecutionVisualState(state);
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
      syncEngineRunningState: (running, scenarioId, observedEpoch) => {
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
            resetExecutionVisualState(state);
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
      reset: () => {
        set((state) => {
          resetExecutionVisualState(state);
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
