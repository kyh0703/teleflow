import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { getTranslations } from '@/lib/i18n/messages';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { chooseOption } from '@/test/choose-option';
import { parsePairs } from './group-input';
import { GroupRoute, groupError, type Group, type Match } from './groups';

const backend = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: backend.list,
  GetRegisterProfile: backend.get,
}));

const caller: Group = { startDn: '0099', endDn: '0100', registerAuth: false };
const receiver: Group = { startDn: '99', endDn: '100', registerAuth: false };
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
  const lab = {
    id: 'lab', revision: 'r1', name: 'Lab A', interval: 0, hasDefault: false, defaultAuthId: '', dnCount: 102,
  };
  const labAccounts = {
    ...lab,
    accounts: [{ dn: '0200', authId: 'alice' }, { dn: '0201', authId: '' }],
    ranges: [{ startDn: '1000', endDn: '1099' }],
  };

  beforeEach(() => {
    backend.list.mockReset().mockResolvedValue([]);
    backend.get.mockReset();
    queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
  });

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
    fireEvent.click(screen.getByRole('button', { name: /caller group/i }));
    return { onCaller, editor: within(screen.getByRole('dialog')) };
  }

  it('edits the DN range and the REGISTER auth choice without any password or account file input', () => {
    const { onCaller, editor } = openEditor(caller);
    expect(document.querySelector('input[type="password"], input[type="file"]')).toBeNull();
    expect(editor.queryByText(/password|CSV/i)).toBeNull();
    fireEvent.change(editor.getByLabelText('End DN'), { target: { value: '0101' } });
    fireEvent.click(editor.getByRole('switch', { name: 'Use REGISTER auth' }));
    fireEvent.click(editor.getByRole('button', { name: 'Apply' }));
    expect(onCaller).toHaveBeenCalledWith({ startDn: '0099', endDn: '0101', registerAuth: true });
  });

  it('fills the DN range from a contiguous block of the applied profile and counts the DNs it covers', async () => {
    backend.list.mockResolvedValue([lab]);
    backend.get.mockResolvedValue(labAccounts);
    const { onCaller, editor } = openEditor({ ...caller, registerAuth: true });
    expect(await editor.findByText('Lab A covers 0 of 2 DNs')).toBeVisible();
    expect(backend.get).toHaveBeenCalledWith('workspace-a', 'lab');
    await chooseOption(editor.getByRole('combobox', { name: 'Fill DNs from profile' }), '1000–1099 · 100 DNs');
    expect(editor.getByLabelText('Start DN')).toHaveValue('1000');
    expect(editor.getByLabelText('End DN')).toHaveValue('1099');
    expect(editor.getByText('Lab A covers 100 of 100 DNs')).toBeVisible();
    fireEvent.change(editor.getByLabelText('End DN'), { target: { value: '1101' } });
    expect(editor.getByText('Lab A covers 100 of 102 DNs')).toBeVisible();
    fireEvent.click(editor.getByRole('button', { name: 'Apply' }));
    expect(onCaller).toHaveBeenCalledWith({ startDn: '1000', endDn: '1101', registerAuth: true });
  });

  it('asks for a profile instead of offering blocks when no profile applies', async () => {
    backend.list.mockResolvedValue([lab, { ...lab, id: 'uat', name: 'UAT' }]);
    const { editor } = openEditor({ ...caller, registerAuth: true });
    expect(await editor.findByText(getTranslations('en').registerProfiles.errors.required)).toBeVisible();
    expect(editor.queryByRole('combobox', { name: 'Fill DNs from profile' })).toBeNull();
    expect(backend.get).not.toHaveBeenCalled();
  });

  it('counts every DN as covered by a default account and offers no block when the profile lists no DN', async () => {
    backend.list.mockResolvedValue([{ ...lab, hasDefault: true, dnCount: 0 }]);
    backend.get.mockResolvedValue({ ...lab, hasDefault: true, dnCount: 0, accounts: [], ranges: [] });
    const { editor } = openEditor({ ...caller, registerAuth: true });
    expect(await editor.findByText('Lab A covers 2 of 2 DNs')).toBeVisible();
    expect(editor.queryByRole('combobox', { name: 'Fill DNs from profile' })).toBeNull();
  });
});
