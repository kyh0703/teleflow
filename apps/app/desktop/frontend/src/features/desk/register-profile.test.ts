import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { workspaceQuery } from '@/features/workspaces/initialize';
import queryClient from '@/lib/query-client';
import { coverGroups, useAppliedProfile } from './register-profile';

const backend = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), selection: vi.fn() }));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: backend.list,
  GetRegisterProfile: backend.get,
  GetRegisterSelection: backend.selection,
}));

const lab = { id: 'lab', revision: 'lab-r1', name: 'Lab A', hasDefault: true, defaultAuthId: '', dnCount: 0 };
const uat = { id: 'uat', revision: 'uat-r1', name: 'UAT', hasDefault: false, defaultAuthId: '', dnCount: 100 };
const uatDetail = {
  ...uat, defaultHasPassword: false, accounts: [], ranges: [{ startDn: '4000', endDn: '4099', hasPassword: true }],
};

beforeEach(() => {
  backend.list.mockReset().mockResolvedValue([lab, uat]);
  backend.get.mockReset().mockResolvedValue(uatDetail);
  backend.selection.mockReset().mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
});

describe('useAppliedProfile', () => {
  it('waits for the selection before it names a profile or reads any accounts', async () => {
    const selection = Promise.withResolvers<unknown>();
    backend.selection.mockReturnValue(selection.promise);
    const { result } = renderHook(() => useAppliedProfile('scenario-1'));
    await waitFor(() => expect(queryClient.getQueryData(['register-profiles', 'workspace-a', 'list'])).toEqual([lab, uat]));

    expect(result.current).toEqual({ status: 'pending' });
    expect(backend.get).not.toHaveBeenCalled();

    await act(async () => selection.resolve({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } }));

    await waitFor(() => expect(result.current).toEqual({ status: 'ready', profile: uat, detail: uatDetail }));
    expect(backend.get.mock.calls).toEqual([['workspace-a', 'uat']]);
  });

  it('waits for the profile list as well', async () => {
    const list = Promise.withResolvers<unknown>();
    backend.list.mockReturnValue(list.promise);
    const { result } = renderHook(() => useAppliedProfile('scenario-1'));
    await waitFor(() => expect(queryClient.getQueryData(['register-profiles', 'workspace-a', 'overlay'])).toBeDefined());

    expect(result.current).toEqual({ status: 'pending' });

    await act(async () => list.resolve([lab, uat]));

    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', profile: uat }));
  });

  it('reports that the selection could not be read instead of saying that no profile applies', async () => {
    const failure = new Error('register_profile_unavailable');
    backend.selection.mockRejectedValue(failure);
    const { result } = renderHook(() => useAppliedProfile('scenario-1'));

    await waitFor(() => expect(result.current).toEqual({ status: 'error', error: failure }));
    expect(backend.get).not.toHaveBeenCalled();
  });

  it('says that no profile applies once both are loaded and nothing is chosen', async () => {
    backend.selection.mockResolvedValue({ defaultProfileId: '', pins: { 'scenario-2': 'uat' } });
    const { result } = renderHook(() => useAppliedProfile('scenario-1'));

    await waitFor(() => expect(result.current).toEqual({ status: 'none' }));
  });
});

const accounts = {
  hasDefault: false,
  accounts: [
    { dn: '99', authId: '' },
    { dn: '100', authId: 'hundred' },
  ],
  ranges: [{ startDn: '1000', endDn: '1099' }],
};

describe('coverGroups', () => {
  it.each([
    ['a range the profile covers in part', [{ startDn: '1098', endDn: '1101' }], { total: 4, matched: 2, unmatched: ['1100', '1101'] }],
    ['a range that grows a digit', [{ startDn: '99', endDn: '100' }], { total: 2, matched: 2, unmatched: [] }],
    ['a growing range past the listed DNs', [{ startDn: '98', endDn: '101' }], { total: 4, matched: 2, unmatched: ['98', '101'] }],
    ['a DN written with other leading zeros', [{ startDn: '099', endDn: '100' }], { total: 2, matched: 1, unmatched: ['099'] }],
    ['an unusable range', [{ startDn: '', endDn: '1005' }], { total: 0, matched: 0, unmatched: [] }],
    [
      'several groups together',
      [{ startDn: '1090', endDn: '1099' }, { startDn: '2000', endDn: '2001' }],
      { total: 12, matched: 10, unmatched: ['2000', '2001'] },
    ],
  ])('counts %s', (_, groups, expected) => {
    expect(coverGroups(accounts, groups)).toEqual(expected);
  });

  it('names at most 20 uncovered DNs across groups and still counts all of them', () => {
    const cover = coverGroups(accounts, [
      { startDn: '2000', endDn: '2014' },
      { startDn: '3000', endDn: '3014' },
    ]);
    expect(cover).toMatchObject({ total: 30, matched: 0 });
    expect(cover.unmatched).toHaveLength(20);
    expect([cover.unmatched[0], cover.unmatched[19]]).toEqual(['2000', '3004']);
  });

  it('treats every DN as covered when the profile has a default account', () => {
    expect(coverGroups({ ...accounts, hasDefault: true }, [{ startDn: '7000', endDn: '7009' }])).toEqual({
      total: 10, matched: 10, unmatched: [],
    });
  });
});
