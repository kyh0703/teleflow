import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { parsePairs } from './group-input';
import { GroupRoute, groupError, type Group, type Match } from './groups';

const caller: Group = { startDn: '0099', endDn: '0100' };
const receiver: Group = { startDn: '99', endDn: '100' };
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
});

describe('group editor', () => {
  const pbx = {
    id: 'a',
    name: 'Lab',
    host: 'localhost',
    port: '5060',
    registerInterval: '60',
    transport: 'UDP' as const,
  };

  function openEditor(group: Group) {
    const onCaller = vi.fn<(group: Group) => void>();
    render(
      <I18nProvider>
        <GroupRoute
          caller={group}
          receiver={receiver}
          match={sequential}
          profile={pbx}
          profiles={[pbx]}
          onProfile={() => {}}
          onReceiver={() => {}}
          onMatch={() => {}}
          onCaller={onCaller}
          registrationOnly={false}
          disabled={false}
        />
      </I18nProvider>,
    );
    const tile = screen.getByRole('button', { name: /caller group/i });
    const label = tile.textContent;
    fireEvent.click(tile);
    return { onCaller, label, editor: within(screen.getByRole('dialog')) };
  }

  it('shows and asks for the DN range only: no REGISTER switch, profile block select, coverage line or secret input', () => {
    const { onCaller, label, editor } = openEditor(caller);
    expect(label).toBe('Caller group0099 – 01002 lines');
    expect(editor.getAllByRole('textbox')).toHaveLength(2);
    expect(editor.queryByRole('switch')).toBeNull();
    expect(editor.queryByRole('combobox')).toBeNull();
    expect(editor.queryByRole('status')).toBeNull();
    expect(document.querySelector('input[type="password"], input[type="file"]')).toBeNull();
    fireEvent.change(editor.getByLabelText('End DN'), { target: { value: '0101' } });
    fireEvent.click(editor.getByRole('button', { name: 'Apply' }));
    expect(onCaller).toHaveBeenCalledWith({ startDn: '0099', endDn: '0101' });
  });
});
