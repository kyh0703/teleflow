import { describe, expect, it } from 'vitest';

import {
  commandHasPropertiesNumberField,
  commandHasPropertiesPanel,
  getCanonicalCommandName,
  getCommandDisplayNumber,
  getResponseCodeLabel,
  getResponseCodeSuggestions,
  getSipInstanceNumberSuggestions,
  isContextOnlyCommand,
  isNumberFirstCommand,
  isRejectCommand,
  normalizeCommandNumberUpdate,
  nodeHasPropertiesPanel,
  parseResponseCodeInput,
  usesInlineEventEditor,
  usesInlineCommandEditor,
} from './command-number';

describe('command-number', () => {
  it('prefers number over legacy fields', () => {
    expect(
      getCommandDisplayNumber({
        label: 'MakeCall',
        command: 'MakeCall',
        number: '4300_1',
        targetUri: 'sip:200@example.com',
      })
    ).toBe('4300_1');
  });

  it('extracts display number from legacy makecall targetUri', () => {
    expect(
      getCommandDisplayNumber({
        label: 'MakeCall',
        command: 'MakeCall',
        targetUri: 'sip:200@example.com',
      })
    ).toBe('200');

    expect(
      getCommandDisplayNumber({
        label: 'MakeCall',
        command: 'MakeCall',
        targetUri: '200',
      })
    ).toBe('200');
  });

  it('uses legacy blind transfer targetUser as fallback summary', () => {
    expect(
      getCommandDisplayNumber({
        label: 'BlindTransfer',
        command: 'BlindTransfer',
        targetUser: 'carol',
        targetHost: 'pbx.example.com',
      })
    ).toBe('carol');
  });

  it('normalizes number updates by clearing legacy target fields', () => {
    expect(normalizeCommandNumberUpdate('4300')).toEqual({
      number: '4300',
      targetUri: undefined,
      targetUser: undefined,
      targetHost: undefined,
    });
  });

  it('returns deduped non-empty sip instance number suggestions', () => {
    expect(
      getSipInstanceNumberSuggestions([
        { id: 'a', type: 'sipInstance', position: { x: 0, y: 0 }, data: { dn: '4300' } } as any,
        { id: 'phone-a', type: 'phone', position: { x: 0, y: 0 }, data: { dn: '4301' } } as any,
        { id: 'trunk-a', type: 'trunk', position: { x: 0, y: 0 }, data: { label: 'Inbound Trunk' } } as any,
        { id: 'b', type: 'sipInstance', position: { x: 0, y: 0 }, data: { dn: '4300' } } as any,
        { id: 'c', type: 'sipInstance', position: { x: 0, y: 0 }, data: { dn: '4300_1' } } as any,
        { id: 'd', type: 'sipInstance', position: { x: 0, y: 0 }, data: { dn: '  ' } } as any,
      ])
    ).toEqual(['4300', '4301', '4300_1']);
  });

  it('recognizes number-first, context-only, and inline-editor commands', () => {
    expect(isNumberFirstCommand('MakeCall')).toBe(true);
    expect(isNumberFirstCommand('BlindTransfer')).toBe(true);
    expect(isNumberFirstCommand('Answer')).toBe(false);
    expect(isContextOnlyCommand('Answer')).toBe(true);
    expect(isContextOnlyCommand('Release')).toBe(true);
    expect(isContextOnlyCommand('Reject')).toBe(false);
    expect(isContextOnlyCommand('PlayAudio')).toBe(false);
    expect(isRejectCommand('Reject')).toBe(true);
    expect(isRejectCommand('Respond')).toBe(true);
    expect(getCanonicalCommandName('Respond')).toBe('Reject');
    expect(usesInlineCommandEditor('MakeCall')).toBe(true);
    expect(usesInlineCommandEditor('BlindTransfer')).toBe(true);
    expect(usesInlineCommandEditor('SendDTMF')).toBe(true);
    expect(usesInlineCommandEditor('Ringing')).toBe(false);
    expect(usesInlineCommandEditor('Reject')).toBe(true);
    expect(usesInlineCommandEditor('Respond')).toBe(true);
    expect(usesInlineEventEditor('Timeout')).toBe(true);
    expect(usesInlineEventEditor('Incoming')).toBe(true);
    expect(commandHasPropertiesPanel('MakeCall')).toBe(false);
    expect(commandHasPropertiesPanel('BlindTransfer')).toBe(false);
    expect(commandHasPropertiesPanel('SendDTMF')).toBe(false);
    expect(commandHasPropertiesPanel('Ringing')).toBe(false);
    expect(commandHasPropertiesPanel('Reject')).toBe(false);
    expect(commandHasPropertiesPanel('Respond')).toBe(false);
    expect(commandHasPropertiesNumberField('MakeCall')).toBe(false);
    expect(commandHasPropertiesNumberField('BlindTransfer')).toBe(false);
  });

  it('formats and parses reject response code suggestions', () => {
    expect(getResponseCodeLabel(486)).toBe('486 Busy Here');
    expect(getResponseCodeSuggestions()).toContain('480 Temporarily unavailable');
    expect(getResponseCodeSuggestions()).not.toContain('180 Ringing');
    expect(parseResponseCodeInput('480')).toBe(480);
    expect(parseResponseCodeInput('480 Temporarily unavailable')).toBe(480);
    expect(parseResponseCodeInput('48')).toBeUndefined();
  });

  it('hides the properties panel for inline-editor and Ringing nodes', () => {
    expect(
      nodeHasPropertiesPanel({
        id: 'makecall',
        type: 'command',
        position: { x: 0, y: 0 },
        data: { label: 'MakeCall', command: 'MakeCall' },
      } as any)
    ).toBe(false);

    expect(
      nodeHasPropertiesPanel({
        id: 'transfer',
        type: 'command',
        position: { x: 0, y: 0 },
        data: { label: 'BlindTransfer', command: 'BlindTransfer' },
      } as any)
    ).toBe(false);

    expect(
      nodeHasPropertiesPanel({
        id: 'dtmf',
        type: 'command',
        position: { x: 0, y: 0 },
        data: { label: 'SendDTMF', command: 'SendDTMF' },
      } as any)
    ).toBe(false);

    expect(
      nodeHasPropertiesPanel({
        id: 'reject',
        type: 'command',
        position: { x: 0, y: 0 },
        data: { label: 'Reject', command: 'Reject' },
      } as any)
    ).toBe(false);

    expect(
      nodeHasPropertiesPanel({
        id: 'ringing',
        type: 'command',
        position: { x: 0, y: 0 },
        data: { label: 'Ringing', command: 'Ringing' },
      } as any)
    ).toBe(false);

    expect(
      nodeHasPropertiesPanel({
        id: 'incoming',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { label: 'Incoming', event: 'Incoming' },
      } as any)
    ).toBe(false);

    expect(
      nodeHasPropertiesPanel({
        id: 'timeout',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { label: 'Timeout', event: 'Timeout' },
      } as any)
    ).toBe(false);

    expect(
      nodeHasPropertiesPanel({
        id: 'held',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { label: 'Held', event: 'Held' },
      } as any)
    ).toBe(false);
  });
});
