import { useShallow } from 'zustand/react/shallow';
import { createStore } from '@/lib/store';
import { EventsOn, EventsOff } from '../../../../wailsjs/runtime/runtime';
import type {
  ScenarioExecutionStatus,
  NodeExecutionState,
  ActionLog,
  NodeStateEvent,
  ActionLogEvent,
  ActionLogSource,
  ScenarioStartedEvent,
  ScenarioCompletedEvent,
  ScenarioFailedEvent,
  ScenarioStoppedEvent,
  EdgeAnimationMessage,
  ExecutionTimelineRun,
  ExecutionTimelineRunStatus,
} from '../types/execution';
import { EXECUTION_EVENTS } from '../types/execution';

interface ExecutionStoreState {
  status: ScenarioExecutionStatus;
  activeScenarioId: string | null;
  activeTimelineRunId: string | null;
  engineSyncEpoch: number;
  nodeStates: Record<string, NodeExecutionState>;
  actionLogs: ActionLog[];
  sipMessages: ActionLog[];
  timelineRuns: ExecutionTimelineRun[];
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
const MAX_TIMELINE_RUNS = 12;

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

function trimLabel(label?: string | null): string | undefined {
  const trimmed = label?.trim();
  return trimmed ? trimmed : undefined;
}

function resetExecutionVisualState(state: ExecutionStoreState) {
  state.status = 'idle';
  state.activeScenarioId = null;
  state.activeTimelineRunId = null;
  state.engineSyncEpoch += 1;
  state.nodeStates = {};
  state.edgeAnimations = [];
  state.scenarioError = null;
}

function resetTimelineState(state: ExecutionStoreState) {
  state.sipMessages = [];
}

function buildTimelineRunId(event: ScenarioStartedEvent): string {
  return `${event.scenarioId}:${event.timestamp}`;
}

function findTimelineRun(
  state: ExecutionStoreState,
  runId: string | null
): ExecutionTimelineRun | undefined {
  if (!runId) {
    return undefined;
  }

  return state.timelineRuns.find((run) => run.id === runId);
}

function trimTimelineRuns(state: ExecutionStoreState) {
  if (state.timelineRuns.length <= MAX_TIMELINE_RUNS) {
    return;
  }

  state.timelineRuns.splice(0, state.timelineRuns.length - MAX_TIMELINE_RUNS);
}

function finalizeTimelineRun(
  state: ExecutionStoreState,
  status: ExecutionTimelineRunStatus,
  timestamp: number
) {
  const run = findTimelineRun(state, state.activeTimelineRunId);
  if (!run) {
    state.activeTimelineRunId = null;
    return;
  }

  run.status = status;
  run.completedAt = timestamp;
  run.latestTimestamp = Math.max(run.latestTimestamp, timestamp);
  state.activeTimelineRunId = null;
}

function appendToActionLogs(state: ExecutionStoreState, log: ActionLog) {
  state.actionLogs.push(log);
  if (state.actionLogs.length > MAX_ACTION_LOGS) {
    state.actionLogs.splice(0, state.actionLogs.length - MAX_ACTION_LOGS);
  }
}

function appendToCurrentTimeline(state: ExecutionStoreState, log: ActionLog) {
  state.sipMessages.push(log);
  if (state.sipMessages.length > MAX_ACTION_LOGS) {
    state.sipMessages.splice(0, state.sipMessages.length - MAX_ACTION_LOGS);
  }

  const run = findTimelineRun(state, state.activeTimelineRunId);
  if (!run) {
    return;
  }

  run.sipMessages.push(log);
  if (run.sipMessages.length > MAX_ACTION_LOGS) {
    run.sipMessages.splice(0, run.sipMessages.length - MAX_ACTION_LOGS);
  }

  run.latestTimestamp = Math.max(run.latestTimestamp, log.timestamp);
  if (log.scenarioName) {
    run.scenarioLabel = log.scenarioName;
  }
}

export const useExecutionStore = createStore<ExecutionStore>(
  (set, get) => ({
    status: 'idle',
    activeScenarioId: null,
    activeTimelineRunId: null,
    engineSyncEpoch: 0,
    nodeStates: {},
    actionLogs: [],
    sipMessages: [],
    timelineRuns: [],
    edgeAnimations: [],
    scenarioError: null,
    actions: {
      startListening: () => {
        EventsOn(EXECUTION_EVENTS.NODE_STATE, (event: NodeStateEvent) => {
          get().actions.updateNodeState(event);
        });

        EventsOn(EXECUTION_EVENTS.ACTION_LOG, (event: ActionLogEvent) => {
          get().actions.addActionLog(event);
        });

        EventsOn(EXECUTION_EVENTS.STARTED, (event: ScenarioStartedEvent) => {
          set((state) => {
            const runId = buildTimelineRunId(event);
            state.timelineRuns.push({
              id: runId,
              scenarioId: event.scenarioId,
              scenarioLabel: trimLabel(event.scenarioName) || event.scenarioId,
              startedAt: event.timestamp,
              latestTimestamp: event.timestamp,
              status: 'running',
              sipMessages: [],
            });
            trimTimelineRuns(state);
            resetTimelineState(state);
            state.status = 'running';
            state.activeScenarioId = event.scenarioId;
            state.activeTimelineRunId = runId;
            state.scenarioError = null;
          });
        });

        EventsOn(EXECUTION_EVENTS.COMPLETED, (event: ScenarioCompletedEvent) => {
          set((state) => {
            finalizeTimelineRun(state, 'completed', event.timestamp);
            resetExecutionVisualState(state);
          });
        });

        EventsOn(EXECUTION_EVENTS.FAILED, (event: ScenarioFailedEvent) => {
          set((state) => {
            finalizeTimelineRun(state, 'failed', event.timestamp);
            state.status = 'failed';
            state.activeScenarioId = null;
            state.activeTimelineRunId = null;
            state.edgeAnimations = [];
            state.scenarioError = event.error;
          });
        });

        EventsOn(EXECUTION_EVENTS.STOPPED, (event: ScenarioStoppedEvent) => {
          set((state) => {
            finalizeTimelineRun(state, 'stopped', event.timestamp);
            resetExecutionVisualState(state);
          });
        });
      },
      stopListening: () => {
        EventsOff(
          EXECUTION_EVENTS.NODE_STATE,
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
            finalizeTimelineRun(state, 'stopped', Date.now());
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
      addActionLog: (event) => {
        set((state) => {
          const sipMessage = event.sipMessage
            ? {
                ...event.sipMessage,
                callId: event.sipMessage.callId || event.callId,
              }
            : undefined;
          const scenarioName = trimLabel(event.scenarioName);

          const newLog: ActionLog = {
            id: `${event.timestamp}-${state.actionLogs.length}`,
            sequence: event.sequence,
            timestamp: event.timestamp,
            nodeId: event.nodeId,
            instanceId: event.instanceId,
            instanceLabel: event.instanceLabel,
            scenarioName,
            callId: event.callId,
            message: event.message,
            level: event.level,
            source: resolveLogSource(event),
            sipMessage,
          };

          appendToActionLogs(state, newLog);

          if (event.sipMessage) {
            appendToCurrentTimeline(state, newLog);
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
          state.timelineRuns = [];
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

export const useExecutionTimelineRuns = () =>
  useExecutionStore((state) => state.timelineRuns);

export const useExecutionScenarioError = () =>
  useExecutionStore((state) => state.scenarioError);

export const useExecutionNodeState = (nodeId: string) =>
  useExecutionStore((state) => state.nodeStates[nodeId]);

export const useExecutionNodeStates = () =>
  useExecutionStore((state) => state.nodeStates);

export const useExecutionEdgeAnimations = (edgeId: string) =>
  useExecutionStore(
    useShallow((state) => state.edgeAnimations.filter((animation) => animation.edgeId === edgeId))
  );

export const useExecutionActions = () =>
  useExecutionStore((state) => state.actions);
