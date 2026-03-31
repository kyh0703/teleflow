import type { Node } from '@xyflow/react';

import type { CommandNodeData } from '../types/scenario';

const NUMBER_COMMANDS = new Set(['MakeCall', 'BlindTransfer']);
const INLINE_EDITOR_COMMANDS = new Set(['MakeCall', 'BlindTransfer', 'SendDTMF']);
const INLINE_EDITOR_EVENTS = new Set(['INCOMING', 'TIMEOUT']);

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

export function usesInlineCommandEditor(command: string): boolean {
  return INLINE_EDITOR_COMMANDS.has(command);
}

export function usesInlineEventEditor(event: string): boolean {
  return INLINE_EDITOR_EVENTS.has(event);
}

export function commandHasPropertiesPanel(command: string): boolean {
  return !isContextOnlyCommand(command) && !usesInlineCommandEditor(command);
}

export function commandHasPropertiesNumberField(command: string): boolean {
  return isNumberFirstCommand(command) && !usesInlineCommandEditor(command);
}

export function nodeHasPropertiesPanel(node: Node | undefined): boolean {
  if (!node) {
    return false;
  }

  if (node.type === 'event') {
    const event = typeof node.data?.event === 'string' ? node.data.event : '';
    return !usesInlineEventEditor(event);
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
    if (node.type !== 'sipInstance') {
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
