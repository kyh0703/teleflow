import type { Node } from '@xyflow/react';

// Node categories constant
export const NODE_CATEGORIES = {
  SIP_INSTANCE: 'sipInstance',
  START_POOL: 'startPool',
  COMMAND: 'command',
  EVENT: 'event',
} as const;

// Command types (MVP Phase 2 + inbound ringing + v1.2 Hold/Retrieve/BlindTransfer + v1.3 MuteTransfer UI)
export const COMMAND_TYPES = ['MakeCall', 'Answer', 'Ringing', 'Reject', 'Release', 'PlayAudio', 'SendDTMF', 'Hold', 'Retrieve', 'BlindTransfer', 'MuteTransfer'] as const;

// Event types (backend-supported set)
export const EVENT_TYPES = [
  'Incoming',
  'Disconnected',
  'Alerted',
  'Connected',
  'Timeout',
  'Held',
  'Retrieved',
  'Transferred',
  'DtmfReceived',
] as const;

export const INCOMING_MATCH_MODES = ['any_caller', 'caller_number'] as const;
export type IncomingMatchMode = (typeof INCOMING_MATCH_MODES)[number];

// Instance color presets
export const INSTANCE_COLORS = [
  '#3b82f6', // blue
  '#14b8a6', // teal
  '#f97316', // orange
  '#a855f7', // purple
  '#ec4899', // pink
  '#06b6d4', // cyan
] as const;

// Available codecs for SIP instances
export const AVAILABLE_CODECS = ['PCMU', 'PCMA'] as const;

// Default codec selection (all codecs enabled, PCMU first)
export const DEFAULT_CODECS: string[] = ['PCMU', 'PCMA'];
export const DEFAULT_CALL_ID = 'call-1';
export const PLAY_AUDIO_PLAYBACK_MODES = ['loop', 'input_timeout'] as const;
export const START_NODE_TITLE = 'SIP';
export const START_POOL_TITLE = 'SIP Pool';
export const START_SOURCE_TITLE = 'SIP Source';
export const LEGACY_SIP_DEVICE_TITLE = 'SIP DEVICE';
export const LEGACY_START_TITLE = 'Start';
export const LEGACY_START_NODE_TITLE = 'Start Node';
export const LEGACY_SIP_INSTANCE_TITLE = 'SIP Instance';

// Builder start nodes keep the legacy persisted type for scenario/runtime compatibility.
export const START_NODE_TYPE = NODE_CATEGORIES.SIP_INSTANCE;
export const START_POOL_TYPE = NODE_CATEGORIES.START_POOL;

export function isDefaultStartNodeLabel(label: string | undefined): boolean {
  return (
    label === '' ||
    label === START_NODE_TITLE ||
    label === LEGACY_SIP_DEVICE_TITLE ||
    label === LEGACY_START_TITLE ||
    label === LEGACY_START_NODE_TITLE ||
    label === LEGACY_SIP_INSTANCE_TITLE
  );
}

// Start Node (persisted as legacy `sipInstance`)
export interface SipInstanceNodeData extends Record<string, unknown> {
  label: string;
  dn?: string;
  register: boolean;
  registerAuth?: boolean;
  authId?: string;
  authPassword?: string;
  pbxInstanceId?: string;
  serverId?: string;
  pbxHost?: string;
  pbxPort?: string;
  pbxTransport?: string;
  registerIntervalSeconds?: number;
  useCustomLocalEndpoint?: boolean;
  localIp?: string;
  localPort?: string;
  color: string;
  codecs?: string[]; // ["PCMU", "PCMA"] — codec priority order
}

export type SipInstanceNode = Node<SipInstanceNodeData, 'sipInstance'>;

export interface StartPoolNodeData extends Record<string, unknown> {
  label: string;
  startDn?: string;
  endDn?: string;
  register: boolean;
  pbxInstanceId?: string;
  serverId?: string;
  pbxHost?: string;
  pbxPort?: string;
  pbxTransport?: string;
  registerIntervalSeconds?: number;
  cps?: number | string;
  maxCall?: number | string;
  concurrencyCall?: number | string;
  useCustomLocalEndpoint?: boolean;
  localIp?: string;
  localPort?: string;
  color: string;
  codecs?: string[];
}

export type StartPoolNode = Node<StartPoolNodeData, 'startPool'>;

// Command Node
export interface CommandNodeData extends Record<string, unknown> {
  label: string;
  command: (typeof COMMAND_TYPES)[number];
  callId?: string;
  number?: string; // for MakeCall / BlindTransfer: number-first target identifier
  targetUri?: string; // for MakeCall
  timeout?: number; // milliseconds
  responseCode?: number; // for Reject: SIP failure response code to send for pending inbound dialogs
  filePath?: string; // for PlayAudio / Ringing: WAV or raw PCM file absolute path
  playbackMode?: (typeof PLAY_AUDIO_PLAYBACK_MODES)[number]; // for PlayAudio playback intent
  digits?: string; // for SendDTMF: DTMF digit string (e.g. "1234*#")
  intervalMs?: number; // for SendDTMF: interval between digits in milliseconds (default 100)
  targetUser?: string; // for BlindTransfer: target SIP user
  targetHost?: string; // for BlindTransfer: target SIP host:port
  primaryCallId?: string; // for MuteTransfer: primary dialog call ID
  consultCallId?: string; // for MuteTransfer: consult dialog call ID
}

export type CommandNode = Node<CommandNodeData, 'command'>;

// Event Node
export interface EventNodeData extends Record<string, unknown> {
  label: string;
  event: (typeof EVENT_TYPES)[number];
  number?: string; // for Incoming: caller number to match when matchMode = caller_number
  matchMode?: IncomingMatchMode; // for Incoming: any caller or specific caller number
  callId?: string;
  timeout?: number; // for Timeout event
  expectedDigit?: string; // for DtmfReceived: specific digit to wait for (empty = any digit)
}

export function normalizeIncomingMatchMode(matchMode: string | undefined, number: string | undefined): IncomingMatchMode {
  if (matchMode === 'any_caller' || matchMode === 'caller_number') {
    return matchMode;
  }

  return typeof number === 'string' && number.trim() !== '' ? 'caller_number' : 'any_caller';
}

export type EventNode = Node<EventNodeData, 'event'>;

// Union type for all scenario nodes
export type ScenarioNode = SipInstanceNode | StartPoolNode | CommandNode | EventNode;

// Branch edge data
export interface BranchEdgeData {
  branchType: 'success' | 'failure';
  condition?: string;
}
