import type { Node } from '@xyflow/react';

import type { CommandNodeData } from '../types/scenario';
import { isPhoneNodeType } from '../types/scenario';

const NUMBER_COMMANDS = new Set(['MakeCall', 'BlindTransfer']);
const REJECT_COMMAND_ALIASES = new Set(['Reject', 'Respond']);
const INLINE_EDITOR_COMMANDS = new Set(['MakeCall', 'Answer', 'BlindTransfer', 'SendDTMF', 'Reject', 'Respond']);
const INLINE_EDITOR_EVENTS = { Timeout: true, Incoming: true, DtmfReceived: true };
const COMMANDS_WITHOUT_PROPERTIES_PANEL = new Set(['Ringing']);
const RESPONSE_CODE_OPTIONS = [
  { code: 400, reasonPhrase: 'Bad Request' },
  { code: 401, reasonPhrase: 'Unauthorized' },
  { code: 402, reasonPhrase: 'Payment Required' },
  { code: 403, reasonPhrase: 'Forbidden' },
  { code: 404, reasonPhrase: 'Not Found' },
  { code: 405, reasonPhrase: 'Method Not Allowed' },
  { code: 406, reasonPhrase: 'Not Acceptable' },
  { code: 407, reasonPhrase: 'Proxy Authentication Required' },
  { code: 408, reasonPhrase: 'Request Timeout' },
  { code: 409, reasonPhrase: 'Conflict' },
  { code: 410, reasonPhrase: 'Gone' },
  { code: 413, reasonPhrase: 'Request Entity Too Large' },
  { code: 414, reasonPhrase: 'Request-URI Too Long' },
  { code: 415, reasonPhrase: 'Unsupported Media Type' },
  { code: 416, reasonPhrase: 'Requested Range Not Satisfiable' },
  { code: 420, reasonPhrase: 'Bad Extension' },
  { code: 421, reasonPhrase: 'Extension Required' },
  { code: 423, reasonPhrase: 'Interval Too Brief' },
  { code: 480, reasonPhrase: 'Temporarily unavailable' },
  { code: 481, reasonPhrase: 'Call/Transaction Does Not Exist' },
  { code: 482, reasonPhrase: 'Loop Detected' },
  { code: 483, reasonPhrase: 'Too Many Hops' },
  { code: 484, reasonPhrase: 'Address Incomplete' },
  { code: 485, reasonPhrase: 'Ambiguous' },
  { code: 486, reasonPhrase: 'Busy Here' },
  { code: 487, reasonPhrase: 'Request Terminated' },
  { code: 488, reasonPhrase: 'Not Acceptable Here' },
  { code: 491, reasonPhrase: 'Request Pending' },
  { code: 500, reasonPhrase: 'Internal Server Error' },
  { code: 501, reasonPhrase: 'Not Implemented' },
  { code: 502, reasonPhrase: 'Bad Gateway' },
  { code: 503, reasonPhrase: 'Service Unavailable' },
  { code: 504, reasonPhrase: 'Gateway Timeout' },
  { code: 505, reasonPhrase: 'Version Not Supported' },
  { code: 513, reasonPhrase: 'Message Too Large' },
  { code: 600, reasonPhrase: 'Busy Everywhere' },
  { code: 603, reasonPhrase: 'Decline' },
  { code: 604, reasonPhrase: 'Does Not Exist Anywhere' },
  { code: 606, reasonPhrase: 'Not Acceptable' },
] as const;
const RESPONSE_CODE_REASON_MAP = new Map<number, string>(
  RESPONSE_CODE_OPTIONS.map(({ code, reasonPhrase }) => [code, reasonPhrase])
);
const RESPONSE_CODE_SUGGESTIONS = RESPONSE_CODE_OPTIONS.map(
  ({ code, reasonPhrase }) => `${code} ${reasonPhrase}`
);

function trimString(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function extractLegacyMakeCallNumber(targetUri: string | undefined): string {
  const trimmed = trimString(targetUri);
  if (!trimmed) {
    return '';
  }

  if (!trimmed.startsWith('sip:')) {
    return trimmed;
  }

  const withoutScheme = trimmed.slice(4);
  const atIndex = withoutScheme.indexOf('@');
  return atIndex >= 0 ? withoutScheme.slice(0, atIndex) : withoutScheme;
}

export function getCommandDisplayNumber(data: CommandNodeData): string | null {
  const number = trimString(data.number);
  if (number) {
    return number;
  }

  if (data.command === 'MakeCall') {
    const legacyNumber = extractLegacyMakeCallNumber(data.targetUri);
    return legacyNumber || null;
  }

  if (data.command === 'BlindTransfer') {
    const legacyNumber = trimString(data.targetUser);
    return legacyNumber || null;
  }

  return null;
}

export function isNumberFirstCommand(command: string): boolean {
  return NUMBER_COMMANDS.has(command);
}

export function isContextOnlyCommand(command: string): boolean {
  return command === 'Answer' || command === 'Release' || command === 'Hold' || command === 'Retrieve';
}

export function isRejectCommand(command: string): boolean {
  return REJECT_COMMAND_ALIASES.has(command);
}

export function getCanonicalCommandName(command: string): string {
  return isRejectCommand(command) ? 'Reject' : command;
}

export function usesInlineCommandEditor(command: string): boolean {
  return INLINE_EDITOR_COMMANDS.has(command);
}

export function getResponseCodeLabel(responseCode: number | undefined): string | null {
  if (!Number.isInteger(responseCode)) {
    return null;
  }

  const normalizedResponseCode = responseCode as number;
  const reasonPhrase = RESPONSE_CODE_REASON_MAP.get(normalizedResponseCode) ?? 'SIP Response';
  return `${normalizedResponseCode} ${reasonPhrase}`;
}

export function getResponseCodeSuggestions(): string[] {
  return [...RESPONSE_CODE_SUGGESTIONS];
}

export function parseResponseCodeInput(value: string): number | undefined {
  const trimmed = trimString(value);
  if (!trimmed) {
    return undefined;
  }

  const match = trimmed.match(/^(\d{3})(?:\D|$)/);
  if (!match) {
    return undefined;
  }

  return parseInt(match[1], 10);
}

export function usesInlineEventEditor(event: string): boolean {
  return Object.hasOwn(INLINE_EDITOR_EVENTS, event);
}

export function commandHasPropertiesPanel(command: string): boolean {
  return (
    !isContextOnlyCommand(command) &&
    !usesInlineCommandEditor(command) &&
    !COMMANDS_WITHOUT_PROPERTIES_PANEL.has(command)
  );
}

export function commandHasPropertiesNumberField(command: string): boolean {
  return isNumberFirstCommand(command) && !usesInlineCommandEditor(command);
}

export function nodeHasPropertiesPanel(node: Node | undefined): boolean {
  if (!node) {
    return false;
  }

  if (node.type === 'event') {
    return false;
  }

  if (node.type !== 'command') {
    return true;
  }

  const command = typeof node.data?.command === 'string' ? node.data.command : '';
  return commandHasPropertiesPanel(command);
}

export function normalizeCommandNumberUpdate(number: string): Pick<CommandNodeData, 'number' | 'targetUri' | 'targetUser' | 'targetHost'> {
  return {
    number,
    targetUri: undefined,
    targetUser: undefined,
    targetHost: undefined,
  };
}

export function getSipInstanceNumberSuggestions(nodes: Node[]): string[] {
  const seen = new Set<string>();
  const suggestions: string[] = [];

  nodes.forEach((node) => {
    if (!isPhoneNodeType(node.type)) {
      return;
    }

    const dn = typeof node.data?.dn === 'string' ? node.data.dn.trim() : '';
    if (!dn || seen.has(dn)) {
      return;
    }

    seen.add(dn);
    suggestions.push(dn);
  });

  return suggestions;
}
