import { useShallow } from 'zustand/react/shallow';
import { createStore } from '@/lib/store';
import { EventsOff, EventsOn } from '../../../../wailsjs/runtime/runtime';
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
  nodeStates: Record<string, NodeExecutionState>;
  instanceStates: Record<string, InstanceExecutionState>;
  actionLogs: ActionLog[];
  sipMessages: ActionLog[];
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
  state.nodeStates = {};
  state.instanceStates = {};
  state.edgeAnimations = [];
  state.scenarioError = null;
}

function resetTimelineState(state: ExecutionStoreState) {
  state.sipMessages = [];
}

export const useExecutionStore = createStore<ExecutionStore>(
  (set, get) => ({
    status: 'idle',
    activeScenarioId: null,
    engineSyncEpoch: 0,
    nodeStates: {},
    instanceStates: {},
    actionLogs: [],
    sipMessages: [],
    edgeAnimations: [],
    scenarioError: null,
    actions: {
      startListening: () => {
        EventsOn(EXECUTION_EVENTS.NODE_STATE, (event: NodeStateEvent) => {
          get().actions.updateNodeState(event);
        });

        EventsOn(EXECUTION_EVENTS.INSTANCE_STATE, (event: InstanceStateEvent) => {
          get().actions.updateInstanceState(event);
        });

        EventsOn(EXECUTION_EVENTS.ACTION_LOG, (event: ActionLogEvent) => {
          get().actions.addActionLog(event);
        });

        EventsOn(EXECUTION_EVENTS.STARTED, (event: ScenarioStartedEvent) => {
          set((state) => {
            resetTimelineState(state);
            state.status = 'running';
            state.activeScenarioId = event.scenarioId;
            state.scenarioError = null;
          });
        });

        EventsOn(EXECUTION_EVENTS.COMPLETED, (_event: ScenarioCompletedEvent) => {
          set((state) => {
            resetExecutionVisualState(state);
          });
        });

        EventsOn(EXECUTION_EVENTS.FAILED, (event: ScenarioFailedEvent) => {
          set((state) => {
            state.status = 'failed';
            state.activeScenarioId = null;
            state.edgeAnimations = [];
            state.scenarioError = event.error;
          });
        });

        EventsOn(EXECUTION_EVENTS.STOPPED, (_event: ScenarioStoppedEvent) => {
          set((state) => {
            resetExecutionVisualState(state);
          });
        });
      },
      stopListening: () => {
        EventsOff(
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

          state.actionLogs.push(newLog);
          if (state.actionLogs.length > MAX_ACTION_LOGS) {
            state.actionLogs.splice(0, state.actionLogs.length - MAX_ACTION_LOGS);
          }

          if (event.sipMessage) {
            state.sipMessages.push(newLog);
            if (state.sipMessages.length > MAX_ACTION_LOGS) {
              state.sipMessages.splice(0, state.sipMessages.length - MAX_ACTION_LOGS);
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
          state.sipMessages = [];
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
