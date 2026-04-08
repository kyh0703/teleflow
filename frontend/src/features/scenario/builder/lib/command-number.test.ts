import { describe, expect, it } from 'vitest';

import {
  commandHasPropertiesNumberField,
  commandHasPropertiesPanel,
  getCommandDisplayNumber,
  getSipInstanceNumberSuggestions,
  isContextOnlyCommand,
  isNumberFirstCommand,
  normalizeCommandNumberUpdate,
  nodeHasPropertiesPanel,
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
        { id: 'b', type: 'sipInstance', position: { x: 0, y: 0 }, data: { dn: '4300' } } as any,
        { id: 'c', type: 'sipInstance', position: { x: 0, y: 0 }, data: { dn: '4300_1' } } as any,
        { id: 'd', type: 'sipInstance', position: { x: 0, y: 0 }, data: { dn: '  ' } } as any,
      ])
    ).toEqual(['4300', '4300_1']);
  });

  it('recognizes number-first, context-only, and inline-editor commands', () => {
    expect(isNumberFirstCommand('MakeCall')).toBe(true);
    expect(isNumberFirstCommand('BlindTransfer')).toBe(true);
    expect(isNumberFirstCommand('Answer')).toBe(false);
    expect(isContextOnlyCommand('Answer')).toBe(true);
    expect(isContextOnlyCommand('Release')).toBe(true);
    expect(isContextOnlyCommand('Respond')).toBe(false);
    expect(isContextOnlyCommand('PlayAudio')).toBe(false);
    expect(usesInlineCommandEditor('MakeCall')).toBe(true);
    expect(usesInlineCommandEditor('BlindTransfer')).toBe(true);
    expect(usesInlineCommandEditor('SendDTMF')).toBe(true);
    expect(usesInlineEventEditor('TIMEOUT')).toBe(true);
    expect(usesInlineEventEditor('INCOMING')).toBe(true);
    expect(commandHasPropertiesPanel('MakeCall')).toBe(false);
    expect(commandHasPropertiesPanel('BlindTransfer')).toBe(false);
    expect(commandHasPropertiesPanel('SendDTMF')).toBe(false);
    expect(commandHasPropertiesPanel('Respond')).toBe(true);
    expect(commandHasPropertiesNumberField('MakeCall')).toBe(false);
    expect(commandHasPropertiesNumberField('BlindTransfer')).toBe(false);
  });

  it('hides the properties panel for inline-editor nodes only', () => {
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
        id: 'incoming',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { label: 'Incoming', event: 'INCOMING' },
      } as any)
    ).toBe(false);

    expect(
      nodeHasPropertiesPanel({
        id: 'timeout',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { label: 'Timeout', event: 'TIMEOUT' },
      } as any)
    ).toBe(false);

    expect(
      nodeHasPropertiesPanel({
        id: 'held',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { label: 'Held', event: 'HELD' },
      } as any)
    ).toBe(false);
  });
});
