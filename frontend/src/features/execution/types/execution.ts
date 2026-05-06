export type NodeExecutionStatus = 'pending' | 'running' | 'completed' | 'failed';

export type InstanceExecutionPhase = 'register';

export type ScenarioExecutionStatus = 'idle' | 'running' | 'completed' | 'failed' | 'stopped';

export const EXECUTION_EVENTS = {
  NODE_STATE: 'scenario:node-state',
  INSTANCE_STATE: 'scenario:instance-state',
  ACTION_LOG: 'scenario:action-log',
  STARTED: 'scenario:started',
  COMPLETED: 'scenario:completed',
  FAILED: 'scenario:failed',
  STOPPED: 'scenario:stopped',
} as const;

export type ActionLogSource = 'action' | 'backend' | 'library' | 'sip';

export interface SIPMessageDetail {
  direction: 'sent' | 'received';
  messageType?: 'request' | 'response';
  method?: string;
  responseCode?: number;
  reasonPhrase?: string;
  callId?: string;
  from?: string;
  to?: string;
  note?: string;
  raw?: string;
}

export interface EdgeAnimationMessage {
  id: string;
  edgeId: string;
  method: string;
  timestamp: number;
  duration: number;
}

export interface NodeStateEvent {
  nodeId: string;
  previousState: NodeExecutionStatus;
  newState: NodeExecutionStatus;
  timestamp: number;
}

export interface InstanceStateEvent {
  instanceId: string;
  phase: InstanceExecutionPhase;
  previousState: NodeExecutionStatus;
  newState: NodeExecutionStatus;
  timestamp: number;
}

export interface ActionLogEvent {
  sequence?: number;
  timestamp: number;
  nodeId: string;
  instanceId: string;
  instanceLabel?: string;
  callId?: string;
  message: string;
  level: 'info' | 'warning' | 'error';
  source?: ActionLogSource;
  sipMessage?: SIPMessageDetail;
}

export interface ScenarioStartedEvent {
  scenarioId: string;
  timestamp: number;
}

export interface ScenarioCompletedEvent {
  scenarioId: string;
  timestamp: number;
}

export interface ScenarioFailedEvent {
  timestamp: number;
  error: string;
}

export interface ScenarioStoppedEvent {
  timestamp: number;
}

export type LastRunOutcome = 'completed' | 'failed';

export interface NodeExecutionState {
  nodeId: string;
  status: NodeExecutionStatus;
  startedAt?: number;
  completedAt?: number;
}

export interface InstanceExecutionState {
  instanceId: string;
  phase: InstanceExecutionPhase;
  status: NodeExecutionStatus;
  startedAt?: number;
  completedAt?: number;
}

export interface ActionLog {
  id: string;
  sequence?: number;
  timestamp: number;
  nodeId: string;
  instanceId: string;
  instanceLabel?: string;
  callId?: string;
  message: string;
  level: 'info' | 'warning' | 'error';
  source: ActionLogSource;
  sipMessage?: SIPMessageDetail;
}

export interface LastRunResult {
  outcome: LastRunOutcome;
  scenarioId: string | null;
  finishedAt: number;
  failedNodeId?: string;
  failureReason?: string;
  nodeStates: Record<string, NodeExecutionState>;
  instanceStates: Record<string, InstanceExecutionState>;
}
