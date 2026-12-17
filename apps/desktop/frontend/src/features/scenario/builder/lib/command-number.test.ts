import { describe, expect, it } from 'vitest';

import {
  getCanonicalCommandName,
  getCommandDisplayNumber,
  getResponseCodeLabel,
  getResponseCodeSuggestions,
  getSipInstanceNumberSuggestions,
  isRejectCommand,
  normalizeCommandNumberUpdate,
  parseResponseCodeInput,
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

  it('treats saved Respond nodes as Reject without changing other commands', () => {
    expect(isRejectCommand('Reject')).toBe(true);
    expect(isRejectCommand('Respond')).toBe(true);
    expect(getCanonicalCommandName('Respond')).toBe('Reject');
    expect(getCanonicalCommandName('Answer')).toBe('Answer');
  });

  it('formats and parses reject response code suggestions', () => {
    expect(getResponseCodeLabel(486)).toBe('486 Busy Here');
    expect(getResponseCodeSuggestions()).toContain('480 Temporarily unavailable');
    expect(getResponseCodeSuggestions()).not.toContain('180 Ringing');
    expect(parseResponseCodeInput('480')).toBe(480);
    expect(parseResponseCodeInput('480 Temporarily unavailable')).toBe(480);
    expect(parseResponseCodeInput('48')).toBeUndefined();
  });
});
