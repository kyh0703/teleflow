import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { parseAccounts, parsePairs } from './group-input';
import { GroupRoute, groupError, type Group, type Match } from './groups';

const caller: Group = { startDn: '0099', endDn: '0100', authPassword: '' };
const receiver: Group = { startDn: '99', endDn: '100', authPassword: '' };
const sequential: Match = { mode: 'sequential', target: '' };

describe('operator DN groups', () => {
  it('checks the DNs actually produced by zero padding, including when the range grows a digit', () => {
    expect(groupError(caller, receiver, sequential, false, false)).toBeUndefined();
    expect(groupError({ ...caller, startDn: '099', endDn: '100' }, receiver, sequential, false, false)).toMatch(/overlap/i);
    expect(groupError({ ...caller, endDn: '100' }, receiver, sequential, false, false)).toBeTruthy();
  });

  it('requires a corresponding receiver for each fixed offset only in sequential mode', () => {
    const smaller = { ...receiver, endDn: '99' };
    expect(groupError(caller, smaller, sequential, false, false)).toBeTruthy();
    for (const mode of ['random', 'roundRobin'] as const) {
      expect(groupError(caller, smaller, { mode, target: '' }, false, false)).toBeUndefined();
    }
  });

  it('skips unused groups, but requires the pilot to have a valid receiver group', () => {
    const missing = { ...receiver, startDn: '' };
    expect(groupError(caller, missing, { mode: 'csv', target: '' }, true, false)).toBeUndefined();
    expect(groupError(caller, missing, { mode: 'external', target: '+82*12#' }, false, false)).toBeUndefined();
    expect(groupError(caller, missing, { mode: 'pilot', target: '1588' }, false, false)).toBeTruthy();
    expect(groupError(caller, receiver, { mode: 'external', target: '100@other.invalid' }, false, false)).toBeTruthy();
    expect(groupError(missing, receiver, sequential, true, false)).toBeTruthy();
  });

  it.each(['0101', '0099.1', '9007199254740992'])('rejects a reversed, fractional or unsafe start DN: %s', (startDn) => {
    expect(groupError({ ...caller, startDn }, receiver, sequential, true, false)).toBeTruthy();
  });

  it('bounds the inclusive DN count before execution', () => {
    expect(groupError({ ...caller, startDn: '0', endDn: '9999' }, receiver, sequential, true, false)).toBeUndefined();
    expect(groupError({ ...caller, startDn: '0', endDn: '10000' }, receiver, sequential, true, false)).toBeTruthy();
  });

  it('keeps ordered, repeated CSV pairs and rejects stale mappings after a DN change', () => {
    const pairs = parsePairs('0099,100\n0100,99\n0099,100', caller, receiver, false);
    expect(pairs).toEqual([
      { from: '0099', to: '100' },
      { from: '0100', to: '99' },
      { from: '0099', to: '100' },
    ]);
    expect(typeof parsePairs('from,to\n99,100', caller, receiver, false)).toBe('string');
    expect(
      groupError(
        { ...caller, startDn: '0100' },
        receiver,
        {
          mode: 'csv',
          target: '',
          pairs: [{ from: '0099', to: '100' }],
        },
        false,
        false,
      ),
    ).toBeTruthy();
  });

  it('derives a contiguous group from unsorted CSV and preserves quoted credentials', () => {
    expect(parseAccounts('\uFEFFdn,authId,password\r\n0100,user2,"x, y"\r\n0099, user1 ," a""b "', false)).toEqual({
      ...caller,
      dnAccounts: [
        { dn: '0100', authId: 'user2', password: 'x, y' },
        { dn: '0099', authId: 'user1', password: ' a"b ' },
      ],
    });
  });

  it.each([
    'dn,authId,password\n0099,u,secret\n0099,v,secret',
    'dn,authId,password\n0099,u,secret\n0101,v,secret',
    'dn,authId,password\n0099,"u""v",secret',
    'dn,authId,password\n0099,u,"secret\nextra"',
    'dn,authId,secret+bad\n0099,u,secret',
  ])('rejects invalid account files without echoing their contents', (text) => {
    const error = parseAccounts(text, false);
    expect(typeof error).toBe('string');
    expect(error).not.toContain('secret');
  });
});

it('keeps stored passwords out of the route and dialog while editing a DN range', () => {
  const profile = {
    id: 'a',
    name: 'Lab',
    host: 'localhost',
    port: '5060',
    registerInterval: '60',
    transport: 'UDP' as const,
  };
  let edited: Group | undefined;
  render(
    <I18nProvider>
      <GroupRoute
        caller={{ ...caller, authPassword: 'existing-secret' }}
        receiver={receiver}
        match={sequential}
        profile={profile}
        profiles={[profile]}
        onProfile={() => {}}
        onReceiver={() => {}}
        onMatch={() => {}}
        onCaller={(value) => {
          edited = value;
        }}
        registrationOnly={false}
        disabled={false}
      />
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /caller group/i }));
  expect(document.body.innerHTML).not.toContain('existing-secret');
  fireEvent.change(screen.getByLabelText('End DN'), { target: { value: '0101' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(edited).toEqual({ ...caller, endDn: '0101', authPassword: 'existing-secret' });
});
