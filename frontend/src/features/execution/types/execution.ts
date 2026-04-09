// ?몃뱶 ?ㅽ뻾 ?곹깭
export type NodeExecutionStatus = 'pending' | 'running' | 'completed' | 'failed';

// ?쒕굹由ъ삤 ?ㅽ뻾 ?곹깭
export type ScenarioExecutionStatus = 'idle' | 'running' | 'completed' | 'failed' | 'stopped';
export type ExecutionTimelineRunStatus = 'running' | 'completed' | 'failed' | 'stopped';

// Wails ?대깽???대쫫 ?곸닔
export const EXECUTION_EVENTS = {
  NODE_STATE: 'scenario:node-state',
  ACTION_LOG: 'scenario:action-log',
  STARTED: 'scenario:started',
  COMPLETED: 'scenario:completed',
  FAILED: 'scenario:failed',
  STOPPED: 'scenario:stopped',
} as const;

export type ActionLogSource = 'action' | 'backend' | 'library' | 'sip';

// SIP 硫붿떆吏 ?곸꽭 ?뺣낫
export interface SIPMessageDetail {
  direction: 'sent' | 'received';
  messageType?: 'request' | 'response';
  method?: string;          // INVITE, BYE, ACK, CANCEL
  responseCode?: number;    // 200, 180, 404, 0 (?대떦?놁쓬)
  reasonPhrase?: string;    // Trying, Ringing, OK
  callId?: string;
  from?: string;
  to?: string;
  note?: string;
}

// ?ｌ? ?좊땲硫붿씠??硫붿떆吏
export interface EdgeAnimationMessage {
  id: string;           // 怨좎쑀 ID
  edgeId: string;       // XYFlow edge ID
  method: string;       // SIP 硫붿꽌??(INVITE, BYE ??
  timestamp: number;    // ?쒖옉 ??꾩뒪?ы봽
  duration: number;     // ?좊땲硫붿씠??吏???쒓컙 (ms), 湲곕낯 1000
}

// Go -> Frontend ?대깽???섏씠濡쒕뱶 ???
export interface NodeStateEvent {
  nodeId: string;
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
  scenarioName?: string;
  callId?: string;
  message: string;
  level: 'info' | 'warning' | 'error';
  source?: ActionLogSource;
  sipMessage?: SIPMessageDetail;
}

export interface ScenarioStartedEvent {
  scenarioId: string;
  scenarioName?: string;
  timestamp: number;
}

export interface ScenarioCompletedEvent {
  scenarioId: string;
  scenarioName?: string;
  timestamp: number;
}

export interface ScenarioFailedEvent {
  timestamp: number;
  error: string;
}

export interface ScenarioStoppedEvent {
  timestamp: number;
}

// Store?먯꽌 ?ъ슜?섎뒗 ?몃뱶 ?곹깭
export interface NodeExecutionState {
  nodeId: string;
  status: NodeExecutionStatus;
  startedAt?: number;
  completedAt?: number;
}

// Store?먯꽌 ?ъ슜?섎뒗 ?≪뀡 濡쒓렇
export interface ActionLog {
  id: string;  // 怨좎쑀 ID (timestamp + index)
  sequence?: number;
  timestamp: number;
  nodeId: string;
  instanceId: string;
  instanceLabel?: string;
  scenarioName?: string;
  callId?: string;
  message: string;
  level: 'info' | 'warning' | 'error';
  source: ActionLogSource;
  sipMessage?: SIPMessageDetail;
}

export interface ExecutionTimelineRun {
  id: string;
  scenarioId: string;
  scenarioLabel: string;
  startedAt: number;
  completedAt?: number;
  latestTimestamp: number;
  status: ExecutionTimelineRunStatus;
  sipMessages: ActionLog[];
}
