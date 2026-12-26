import type { NegotiatedAudio } from '../../../../bindings/teleflow/internal/app/runlog/models';

export type NodeExecutionStatus = 'pending' | 'running' | 'completed' | 'failed';

export type InstanceExecutionPhase = 'register';

export type ScenarioExecutionStatus = 'idle' | 'running' | 'completed' | 'failed' | 'stopped';

export const EXECUTION_EVENTS = {
  NODE_STATE: 'scenario:node-state',
  INSTANCE_STATE: 'scenario:instance-state',
  ACTION_LOG: 'scenario:action-log',
  RTP_TREND: 'scenario:rtp-trend',
  RTP_TRAFFIC: 'scenario:rtp-traffic',
  RTP_QUALITY: 'scenario:rtp-quality',
  REGISTRATION: 'scenario:registration',
  STARTED: 'scenario:started',
  COMPLETED: 'scenario:completed',
  FAILED: 'scenario:failed',
  STOPPED: 'scenario:stopped',
} as const;

export type ActionLogSource = 'action' | 'backend' | 'library' | 'sip';

export interface SIPMessageDetail {
  timestampMicros?: number;
  sourceAddr?: string;
  destinationAddr?: string;
  transport?: string;
  contactAddr?: string;
  registrationContacts?: { uri: string; expires?: number; expiresInvalid?: boolean }[];
  registrationExpires?: number;
  registrationExpiresInvalid?: boolean;
  registrationMinExpires?: number;
  registrationRetryAfter?: number;
  viaAddr?: string;
  viaReceived?: string;
  viaRport?: string;
  sdpAudioAddr?: string;
  reasonProtocol?: string;
  reasonCause?: number;
  reasonText?: string;
  fromTag?: string;
  dtmfInfo?: boolean;
  direction: 'sent' | 'received';
  routeKind?: 'pbx' | 'direct' | 'handset';
  pbxId?: string;
  pool?: boolean;
  inDialog?: boolean;
  correlationToken?: string;
  transferToken?: string;
  referTarget?: string;
  referredBy?: string;
  replacesCallId?: string;
  replacesFromTag?: string;
  replacesToTag?: string;
  replacesInvalid?: boolean;
  referStatus?: number;
  referEventId?: number;
  diversion?: string[];
  historyInfo?: string[];
  assertedIdentity?: string[];
  sessionId?: string;
  sessionRemoteId?: string;
  routingHeaders?: Record<string, { values?: string[]; malformed?: boolean }>;
  audioDirection?: string;
  audioCodecs?: string;
  messageType?: 'request' | 'response';
  method?: string;
  responseCode?: number;
  reasonPhrase?: string;
  cseq?: number;
  branch?: string;
  toTag?: string;
  callId?: string;
  from?: string;
  to?: string;
  note?: string;
  hasRaw?: boolean;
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
  negotiatedAudio?: NegotiatedAudio;
}

export interface ScenarioStartedEvent {
  logRunId?: string;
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

export type RegistrationItem = {
  dn: string;
  status: 'registered' | 'failed';
  code: number;
  reason: string;
  authUser: string;
  registrar: string;
  expires: number;
};

export type RegistrationSummary = {
  instanceId: string;
  total: number;
  registered: number;
  failed: number;
  done: boolean;
  items: Record<string, RegistrationItem>;
};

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
  negotiatedAudio?: NegotiatedAudio;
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
