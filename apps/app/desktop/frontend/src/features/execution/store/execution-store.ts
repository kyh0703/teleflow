import { useShallow } from 'zustand/react/shallow';
import { z } from 'zod';
import { createStore } from '@/lib/store';
import { Events } from '@wailsio/runtime';
import type { CallRTPPoint } from '@/features/logs/api';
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
  RegistrationItem,
  RegistrationSummary,
  ScenarioCompletedEvent,
  ScenarioExecutionStatus,
  ScenarioFailedEvent,
  ScenarioStartedEvent,
  ScenarioStoppedEvent,
} from '../types/execution';
import { EXECUTION_EVENTS } from '../types/execution';
import { nextTraffic, trafficKey, type TrafficSample, type TrafficTrack } from '../lib/rtp-traffic';

export interface NodeProgress {
  active: number;
  processed: number;
  failed: number;
}

interface ExecutionStoreState {
  status: ScenarioExecutionStatus;
  activeScenarioId: string | null;
  engineSyncEpoch: number;
  timelinePrimedForRun: boolean;
  nodeStates: Record<string, NodeExecutionState>;
  nodeProgress: Record<string, NodeProgress>;
  instanceStates: Record<string, InstanceExecutionState>;
  actionLogs: ActionLog[];
  sipMessages: ActionLog[];
  registerMessages: ActionLog[];
  callMessages: ActionLog[];
  logRunId?: string;
  rtpByCall: Record<string, CallRTPPoint[]>;
  rtpTraffic: Record<string, TrafficTrack>;
  trafficKeys: string[];
  rtpCallKeys: string[];
  edgeAnimations: EdgeAnimationMessage[];
  scenarioError: string | null;
  lastRunResult: LastRunResult | null;
  registrations: Record<string, RegistrationSummary>;
  registrationScenarioId?: string;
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
const MAX_LIVE_RTP_POINTS = 600;

const registrationItemSchema = z.object({
  dn: z.string().min(1),
  status: z.enum(['registered', 'failed']),
  code: z.number(),
  reason: z.string(),
  authUser: z.string(),
  registrar: z.string(),
  expires: z.number(),
}) satisfies z.ZodType<RegistrationItem>;

const registrationEventSchema = z.object({
  scenarioId: z.string(),
  instanceId: z.string().min(1),
  total: z.number(),
  registered: z.number(),
  failed: z.number(),
  done: z.boolean(),
  items: z.array(registrationItemSchema),
});

type QualitySample = {
  received: number;
  lost: number;
  expectedForLoss: number;
  jitterMs: number | null;
  mos: number | null;
};

interface QualityEvent {
  timestamp: number;
  rtpStartedAt: number;
  logRunId?: string;
  instanceId: string;
  sipCallId?: string;
  rtpQuality?: QualitySample;
  rtpTrend?: QualitySample;
}

function compactRTP(points: CallRTPPoint[]) {
  const sides = new Map<string, { count: number; last: number; loss?: number; jitter?: number; mos?: number }>();
  const keep = new Set<number>();
  for (const [i, point] of points.entries()) {
    let side = sides.get(point.instanceId);
    if (!side) {
      side = { count: 0, last: i };
      sides.set(point.instanceId, side);
    }
    if (side.count++ % 2 === 0) keep.add(i);
    side.last = i;
    if (point.lossPercent != null && (side.loss == null || point.lossPercent > points[side.loss].lossPercent!)) side.loss = i;
    if (point.jitterMs != null && (side.jitter == null || point.jitterMs > points[side.jitter].jitterMs!)) side.jitter = i;
    if (point.mos != null && (side.mos == null || point.mos < points[side.mos].mos!)) side.mos = i;
  }
  for (const { last, loss, jitter, mos } of sides.values()) {
    keep.add(last);
    if (loss != null) keep.add(loss);
    if (jitter != null) keep.add(jitter);
    if (mos != null) keep.add(mos);
  }
  return points.filter((_, index) => keep.has(index));
}

function addQualityPoint(state: ExecutionStoreState, event: QualityEvent) {
  const sample = event.rtpQuality ?? event.rtpTrend;
  if (!event.sipCallId || !sample || event.logRunId !== state.logRunId) return;
  const key = `:${event.sipCallId}`;
  if (!state.rtpByCall[key]) {
    if (state.rtpCallKeys.length === MAX_ACTION_LOGS) {
      delete state.rtpByCall[state.rtpCallKeys.shift()!];
    }
    state.rtpCallKeys.push(key);
    state.rtpByCall[key] = [];
  }
  if (state.rtpByCall[key].length >= MAX_LIVE_RTP_POINTS) {
    state.rtpByCall[key] = compactRTP(state.rtpByCall[key]);
  }
  state.rtpByCall[key].push({
    at: event.timestamp, startedAt: event.rtpStartedAt, instanceId: event.instanceId,
    received: sample.received, lost: sample.lost, jitterMs: sample.jitterMs, mos: sample.mos,
    lossPercent: sample.expectedForLoss > 0 ? sample.lost * 100 / sample.expectedForLoss : null,
    final: event.rtpQuality !== undefined,
  });
}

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
  for (const progress of Object.values(state.nodeProgress)) {
    if (progress.active) progress.active = 0;
  }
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
  state.registrationScenarioId = undefined;
  state.edgeAnimations = [];
  state.scenarioError = null;

  if (options.clearInspection) {
    state.nodeStates = {};
    state.nodeProgress = {};
    state.instanceStates = {};
    state.lastRunResult = null;
  }
}

function resetTimelineState(state: ExecutionStoreState) {
  state.sipMessages = [];
  state.registerMessages = [];
  state.callMessages = [];
  state.logRunId = undefined;
  state.rtpByCall = {};
  state.rtpTraffic = {};
  state.trafficKeys = [];
  state.rtpCallKeys = [];
}

function prepareTimelineForRun(state: ExecutionStoreState) {
  if (state.timelinePrimedForRun) {
    return;
  }

  resetTimelineState(state);
  state.timelinePrimedForRun = true;
}

function prepareRegistrationsForRun(state: ExecutionStoreState, scenarioId: string) {
  if (state.registrationScenarioId === scenarioId) {
    return;
  }

  state.registrations = {};
  state.registrationScenarioId = scenarioId;
}

function prepareExecutionStateForRun(state: ExecutionStoreState) {
  state.nodeStates = {};
  state.nodeProgress = {};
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
    nodeProgress: {},
    instanceStates: {},
    actionLogs: [],
    sipMessages: [],
    registerMessages: [],
    callMessages: [],
    rtpByCall: {},
    rtpTraffic: {},
    trafficKeys: [],
    rtpCallKeys: [],
    edgeAnimations: [],
    scenarioError: null,
    lastRunResult: null,
    registrations: {},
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

        Events.On(EXECUTION_EVENTS.RTP_TRAFFIC, (event) => {
          const data = runtimeData<TrafficSample>(event);
          set((state) => {
            if (state.logRunId !== data.logRunId || !data.sipCallId || !data.instanceId) return;
            const key = trafficKey(data.instanceId, data.sipCallId);
            const previous = state.rtpTraffic[key];
            if (previous && (previous.final || data.timestamp < previous.timestamp)) return;
            if (!previous) {
              if (state.trafficKeys.length === MAX_ACTION_LOGS) delete state.rtpTraffic[state.trafficKeys.shift()!];
              state.trafficKeys.push(key);
            }
            state.rtpTraffic[key] = nextTraffic(previous, data);
          });
        });

        for (const name of [EXECUTION_EVENTS.RTP_TREND, EXECUTION_EVENTS.RTP_QUALITY]) {
          Events.On(name, (event) => {
            const data = runtimeData<QualityEvent>(event);
            set((state) => addQualityPoint(state, data));
          });
        }

        Events.On(EXECUTION_EVENTS.REGISTRATION, (event) => {
          const parsed = registrationEventSchema.safeParse(runtimeData<unknown>(event));
          if (!parsed.success) return;
          const { scenarioId, instanceId, items, ...counts } = parsed.data;
          set((state) => {
            prepareRegistrationsForRun(state, scenarioId);
            const summary = (state.registrations[instanceId] ??= {
              instanceId, total: 0, registered: 0, failed: 0, done: false, items: {},
            });
            Object.assign(summary, counts);
            for (const item of items) {
              if (item.status === 'registered') summary.items[item.dn] = item;
            }
            for (const item of items) {
              if (item.status === 'failed') summary.items[item.dn] = item;
            }
          });
        });

        Events.On(EXECUTION_EVENTS.STARTED, (event) => {
          const data = runtimeData<ScenarioStartedEvent>(event);
          set((state) => {
            prepareTimelineForRun(state);
            state.logRunId = data.logRunId;
            prepareRegistrationsForRun(state, data.scenarioId);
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
            state.registrationScenarioId = undefined;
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
          EXECUTION_EVENTS.RTP_TRAFFIC,
          EXECUTION_EVENTS.RTP_TREND,
          EXECUTION_EVENTS.RTP_QUALITY,
          EXECUTION_EVENTS.REGISTRATION,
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
            if (state.status !== 'running') prepareExecutionStateForRun(state);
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
          const { nodeId, newState, timestamp } = event;
          const terminal = newState === 'completed' || newState === 'failed';
          const progress = state.nodeProgress[nodeId] ??= { active: 0, processed: 0, failed: 0 };
          if (newState === 'running') {
            progress.active++;
          } else if (terminal) {
            if (progress.active) progress.active--;
            progress.processed++;
            if (newState === 'failed') progress.failed++;
          }
          state.nodeStates[nodeId] = {
            nodeId,
            status: progress.active ? 'running' : newState,
            startedAt: newState === 'running' && progress.active === 1 ? timestamp : state.nodeStates[nodeId]?.startedAt,
            completedAt: terminal && !progress.active ? timestamp : undefined,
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
          const trace = event.sipMessage && (event.source !== 'action' || event.sipMessage.raw);
          if (trace && state.status === 'idle' && state.activeScenarioId === null) {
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
            negotiatedAudio: event.negotiatedAudio,
          };

          pushBoundedLog(state.actionLogs, newLog);

          if (trace) {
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
          state.registrations = {};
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

export const useRegistrations = () =>
  useExecutionStore((state) => state.registrations);

const noExecutionStates: Record<string, never> = {};

function matchesRun(state: ExecutionStoreState, scenarioId?: string | null) {
  return scenarioId === undefined || (scenarioId !== null && scenarioId === (state.activeScenarioId ?? state.lastRunResult?.scenarioId));
}

export const useExecutionNodeState = (nodeId: string, scenarioId: string | null) =>
  useExecutionStore((state) => matchesRun(state, scenarioId) ? state.nodeStates[nodeId] : undefined);

export const useExecutionNodeStates = (scenarioId?: string | null) =>
  useExecutionStore((state) => matchesRun(state, scenarioId) ? state.nodeStates : noExecutionStates);

export const useExecutionNodeProgress = (scenarioId?: string | null) =>
  useExecutionStore((state) => matchesRun(state, scenarioId) ? state.nodeProgress : noExecutionStates);

export const useExecutionStepProgress = (nodeId: string, scenarioId: string | null) =>
  useExecutionStore((state) => matchesRun(state, scenarioId) ? state.nodeProgress[nodeId] : undefined);

export const useExecutionInstanceStates = (scenarioId?: string | null) =>
  useExecutionStore((state) => matchesRun(state, scenarioId) ? state.instanceStates : noExecutionStates);

export const useExecutionEdgeAnimations = (edgeId: string) =>
  useExecutionStore(
    useShallow((state) => state.edgeAnimations.filter((animation) => animation.edgeId === edgeId))
  );

export const useExecutionActions = () =>
  useExecutionStore((state) => state.actions);
