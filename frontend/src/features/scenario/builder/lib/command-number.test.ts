import { describe, expect, it } from 'vitest';

import {
  getCommandDisplayNumber,
  getSipInstanceNumberSuggestions,
  isContextOnlyCommand,
  isNumberFirstCommand,
  normalizeCommandNumberUpdate,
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

  it('recognizes number-first and context-only commands', () => {
    expect(isNumberFirstCommand('MakeCall')).toBe(true);
    expect(isNumberFirstCommand('BlindTransfer')).toBe(true);
    expect(isNumberFirstCommand('Answer')).toBe(false);
    expect(isContextOnlyCommand('Answer')).toBe(true);
    expect(isContextOnlyCommand('Release')).toBe(true);
    expect(isContextOnlyCommand('PlayAudio')).toBe(false);
  });
});
