import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import queryClient from '@/lib/query-client';
import { workspaceQuery } from '@/features/workspaces/initialize';
import {
  activeWorkspaceId,
  deleteRegisterProfile,
  fetchRegisterProfile,
  fetchRegisterProfiles,
  formatRegisterProfileError,
  registerProfileErrorKey,
  registerProfileKeys,
  saveRegisterProfile,
  unmatchedDns,
  useRegisterProfile,
  useRegisterProfiles,
} from './api';
import { registerProfilesEn, registerProfilesKo } from './messages';
import { getRegisterOverlay, pinRegisterProfile, setDefaultRegisterProfile } from './overlay-store';
import type { RegisterProfile, RegisterProfileDetail, RegisterProfileInput } from './types';

const backend = vi.hoisted(() => ({
  workspaces: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({
  GetWorkspaces: backend.workspaces,
  ListRegisterProfiles: backend.list,
  GetRegisterProfile: backend.get,
  SaveRegisterProfile: backend.save,
  DeleteRegisterProfile: backend.remove,
}));

const stored = new Map<string, string>();
const password = 'synthetic-Pa55-word';

const lab: RegisterProfile = {
  id: 'lab',
  revision: 'lab-r1',
  name: 'Lab A',
  interval: 0,
  hasDefault: true,
  defaultAuthId: '',
  dnCount: 102,
};
const uat: RegisterProfile = {
  id: 'uat',
  revision: 'uat-r1',
  name: 'Customer UAT',
  interval: 120,
  hasDefault: false,
  defaultAuthId: '',
  dnCount: 2,
};
const labDetail: RegisterProfileDetail = {
  ...lab,
  accounts: [{ dn: '0200', authId: 'alice' }, { dn: '0201', authId: '' }],
  ranges: [{ startDn: '1000', endDn: '1099' }],
};
const input: RegisterProfileInput = {
  id: 'lab',
  revision: 'lab-r1',
  name: 'Lab A',
  interval: 0,
  default: { authId: '', password },
  accounts: [{ dn: '0200', authId: 'alice', password: `${password}-0200` }],
  ranges: [{ startDn: '1000', endDn: '1099', password: `${password}-range` }],
};

function cachedQueries() {
  return JSON.stringify(queryClient.getQueryCache().getAll().map((query) => [query.queryKey, query.state.data]));
}

beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  for (const mock of Object.values(backend)) mock.mockReset();
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
});

afterEach(() => vi.unstubAllGlobals());

describe('activeWorkspaceId', () => {
  it('returns the workspace that is already open', async () => {
    await expect(activeWorkspaceId()).resolves.toBe('workspace-a');
    expect(backend.workspaces).not.toHaveBeenCalled();
  });

  it('asks the backend when the workspace is not loaded yet', async () => {
    queryClient.removeQueries({ queryKey: workspaceQuery.queryKey });
    backend.workspaces.mockResolvedValue({
      activeId: 'default',
      workspaces: [{ id: 'default', name: 'Main', production: false }],
    });
    await expect(activeWorkspaceId()).resolves.toBe('default');
  });
});

describe('fetchRegisterProfiles', () => {
  it('asks the backend every time and replaces the cached list', async () => {
    queryClient.setQueryData(registerProfileKeys.list('workspace-a'), [lab]);
    backend.list
      .mockResolvedValueOnce([{ ...lab, revision: 'lab-r2' }])
      .mockResolvedValueOnce([{ ...lab, revision: 'lab-r3' }, uat]);

    await expect(fetchRegisterProfiles()).resolves.toEqual([{ ...lab, revision: 'lab-r2' }]);
    await expect(fetchRegisterProfiles()).resolves.toEqual([{ ...lab, revision: 'lab-r3' }, uat]);

    expect(backend.list.mock.calls).toEqual([['workspace-a'], ['workspace-a']]);
    expect(queryClient.getQueryData(registerProfileKeys.list('workspace-a'))).toEqual([
      { ...lab, revision: 'lab-r3' },
      uat,
    ]);
  });

  it('keeps only the public profile fields', async () => {
    backend.list.mockResolvedValue([{ ...lab, password, accounts: [{ dn: '0200', authId: 'alice', password }] }]);
    await expect(fetchRegisterProfiles()).resolves.toEqual([lab]);
    expect(cachedQueries()).not.toContain(password);
  });

  it.each([
    ['a profile without a revision', [{ ...lab, revision: '' }]],
    ['a non-numeric DN count', [{ ...lab, dnCount: '102' }]],
    ['a missing list', undefined],
  ])('rejects %s and keeps the cached list', async (_name, response) => {
    queryClient.setQueryData(registerProfileKeys.list('workspace-a'), [lab]);
    backend.list.mockResolvedValue(response);
    await expect(fetchRegisterProfiles()).rejects.toThrow();
    expect(queryClient.getQueryData(registerProfileKeys.list('workspace-a'))).toEqual([lab]);
  });
});

describe('fetchRegisterProfile', () => {
  it('asks the backend every time and caches the accounts without secrets', async () => {
    queryClient.setQueryData(registerProfileKeys.detail('workspace-a', 'lab'), { ...labDetail, revision: 'stale' });
    backend.get.mockResolvedValue({
      ...labDetail,
      accounts: [{ dn: '0200', authId: 'alice', password }, { dn: '0201', authId: '' }],
      ranges: [{ startDn: '1000', endDn: '1099', password }],
    });

    await expect(fetchRegisterProfile('lab')).resolves.toEqual(labDetail);
    await expect(fetchRegisterProfile('lab')).resolves.toEqual(labDetail);

    expect(backend.get.mock.calls).toEqual([['workspace-a', 'lab'], ['workspace-a', 'lab']]);
    expect(queryClient.getQueryData(registerProfileKeys.detail('workspace-a', 'lab'))).toEqual(labDetail);
    expect(cachedQueries()).not.toContain(password);
  });

  it('rejects a profile without its account table', async () => {
    backend.get.mockResolvedValue(lab);
    await expect(fetchRegisterProfile('lab')).rejects.toThrow();
  });
});

describe('saveRegisterProfile', () => {
  it('sends the whole input to the backend and returns the saved profile', async () => {
    const saved = { ...lab, revision: 'lab-r2' };
    backend.save.mockResolvedValue({ ...saved, password });

    await expect(saveRegisterProfile(input)).resolves.toEqual(saved);

    expect(backend.save.mock.calls).toEqual([['workspace-a', input]]);
  });

  it('keeps passwords out of query keys, cached data and mutation variables', async () => {
    let inFlight: { mutating: number; mutations: string; queries: string } | undefined;
    backend.save.mockImplementation(async () => {
      const mutations = queryClient.getMutationCache().getAll();
      inFlight = {
        mutating: queryClient.isMutating(),
        mutations: JSON.stringify(mutations.map(({ options, state }) => [options.mutationKey, state.variables ?? null])),
        queries: cachedQueries(),
      };
      return { ...lab, revision: 'lab-r2' };
    });

    await saveRegisterProfile(input);

    expect(inFlight?.mutating).toBe(1);
    expect(inFlight?.mutations).not.toContain(password);
    expect(JSON.parse(inFlight!.mutations)[0][1]).toBeNull();
    expect(inFlight?.queries).not.toContain(password);
    expect(cachedQueries()).not.toContain(password);
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });

  it('refreshes the mounted list and the detail of the saved profile', async () => {
    backend.list.mockResolvedValue([lab]);
    backend.get.mockResolvedValue(labDetail);
    const list = renderHook(() => useRegisterProfiles());
    const detail = renderHook(() => useRegisterProfile('lab'));
    await waitFor(() => expect(list.result.current.data).toEqual([lab]));
    await waitFor(() => expect(detail.result.current.data).toEqual(labDetail));

    const saved = { ...lab, revision: 'lab-r2', name: 'Lab B' };
    backend.save.mockResolvedValue(saved);
    backend.list.mockResolvedValue([saved]);
    backend.get.mockResolvedValue({ ...labDetail, ...saved });
    await act(async () => {
      await saveRegisterProfile({ ...input, name: 'Lab B' });
    });

    expect(queryClient.getQueryData(registerProfileKeys.list('workspace-a'))).toEqual([saved]);
    expect(queryClient.getQueryData(registerProfileKeys.detail('workspace-a', 'lab'))).toEqual({ ...labDetail, ...saved });
    await waitFor(() => expect(list.result.current.data).toEqual([saved]));
    await waitFor(() => expect(detail.result.current.data).toEqual({ ...labDetail, ...saved }));
  });

  it('passes the backend error on and leaves no pending mutation', async () => {
    backend.save.mockRejectedValue(new Error('register_profile_conflict'));
    await expect(saveRegisterProfile(input)).rejects.toThrow('register_profile_conflict');
    expect(queryClient.isMutating()).toBe(0);
  });
});

describe('deleteRegisterProfile', () => {
  it('deletes by ID and revision, forgets the profile and refreshes the list', async () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'lab');
    pinRegisterProfile('scenario-2', 'uat');
    backend.list.mockResolvedValue([lab, uat]);
    const list = renderHook(() => useRegisterProfiles());
    await waitFor(() => expect(list.result.current.data).toEqual([lab, uat]));
    queryClient.setQueryData(registerProfileKeys.detail('workspace-a', 'lab'), labDetail);
    queryClient.setQueryData(registerProfileKeys.detail('workspace-a', 'uat'), { ...uat, accounts: [], ranges: [] });

    backend.remove.mockResolvedValue(undefined);
    backend.list.mockResolvedValue([uat]);
    await act(async () => {
      await deleteRegisterProfile({ id: 'lab', revision: 'lab-r1' });
    });

    expect(backend.remove.mock.calls).toEqual([['workspace-a', 'lab', 'lab-r1']]);
    expect(getRegisterOverlay()).toEqual({ pins: { 'scenario-2': 'uat' } });
    expect(queryClient.getQueryData(registerProfileKeys.list('workspace-a'))).toEqual([uat]);
    await waitFor(() => expect(list.result.current.data).toEqual([uat]));
    expect(queryClient.getQueryData(registerProfileKeys.detail('workspace-a', 'lab'))).toBeUndefined();
    expect(queryClient.getQueryData(registerProfileKeys.detail('workspace-a', 'uat'))).toEqual({
      ...uat,
      accounts: [],
      ranges: [],
    });
  });

  it('keeps the pins and the cached profile when the backend refuses', async () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'lab');
    queryClient.setQueryData(registerProfileKeys.detail('workspace-a', 'lab'), labDetail);
    backend.remove.mockRejectedValue(new Error('register_profile_changed'));

    await expect(deleteRegisterProfile({ id: 'lab', revision: 'lab-r0' })).rejects.toThrow('register_profile_changed');

    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'lab' } });
    expect(queryClient.getQueryData(registerProfileKeys.detail('workspace-a', 'lab'))).toEqual(labDetail);
    expect(queryClient.isMutating()).toBe(0);
  });
});

describe('profile query hooks', () => {
  it('lists the profiles of the active workspace only', async () => {
    queryClient.setQueryData(registerProfileKeys.list('workspace-b'), [uat]);
    backend.list.mockResolvedValue([lab]);
    const { result } = renderHook(() => useRegisterProfiles());
    await waitFor(() => expect(result.current.data).toEqual([lab]));
    expect(backend.list.mock.calls).toEqual([['workspace-a']]);
  });

  it('waits for a profile ID before loading the detail', async () => {
    backend.get.mockResolvedValue(labDetail);
    const { result, rerender } = renderHook((id: string | undefined) => useRegisterProfile(id), {
      initialProps: undefined as string | undefined,
    });
    expect(result.current.fetchStatus).toBe('idle');
    expect(backend.get).not.toHaveBeenCalled();

    rerender('lab');
    await waitFor(() => expect(result.current.data).toEqual(labDetail));
    expect(backend.get.mock.calls).toEqual([['workspace-a', 'lab']]);
  });

  it('reports a list the backend could not load', async () => {
    backend.list.mockRejectedValue(new Error('register_profile_unavailable'));
    const { result } = renderHook(() => useRegisterProfiles());
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(registerProfileErrorKey(result.current.error)).toBe('unavailable');
  });
});

describe('register profile errors', () => {
  const copy = {
    required: 'pick one',
    unmatched: 'no account for {dns}',
    changed: 'changed',
    unavailable: 'locked',
    invalid: 'bad input',
    conflict: 'duplicate',
    migrationRequired: 'migrate first',
  };

  it.each([
    ['register_profile_required', 'required'],
    ['register_profile_unmatched: 0201, 0202 (+3)', 'unmatched'],
    ['register_profile_changed', 'changed'],
    ['register_profile_unavailable', 'unavailable'],
    ['register_profile_invalid', 'invalid'],
    ['register_profile_conflict', 'conflict'],
    ['register_profile_migration_required', 'migrationRequired'],
  ])('maps %s to %s', (message, key) => {
    expect(registerProfileErrorKey(new Error(`start scenario: ${message}`))).toBe(key);
    expect(registerProfileErrorKey(message)).toBe(key);
  });

  it.each([[new Error('scenario already running')], ['register_profile_'], [undefined], [null], [{ code: 7 }]])(
    'does not map the unrelated error %j',
    (error) => {
      expect(registerProfileErrorKey(error)).toBeNull();
    },
  );

  it('returns the DN list of an unmatched error', () => {
    expect(unmatchedDns(new Error('start scenario: register_profile_unmatched: 0201, 0202 (+3)'))).toBe('0201, 0202 (+3)');
    expect(unmatchedDns('register_profile_unmatched: 0042')).toBe('0042');
    expect(unmatchedDns(new Error('register_profile_unmatched'))).toBe('');
    expect(unmatchedDns(new Error('register_profile_required'))).toBe('');
    expect(unmatchedDns(undefined)).toBe('');
  });

  it('formats known codes with the given copy and keeps other messages as they are', () => {
    expect(formatRegisterProfileError(new Error('run: register_profile_required'), copy)).toBe('pick one');
    expect(formatRegisterProfileError(new Error('register_profile_migration_required'), copy)).toBe('migrate first');
    expect(formatRegisterProfileError(new Error('register_profile_unmatched: 0201, 0202 (+3)'), copy)).toBe(
      'no account for 0201, 0202 (+3)',
    );
    expect(formatRegisterProfileError(new Error('scenario already running'), copy)).toBe('scenario already running');
    expect(formatRegisterProfileError('dial tcp: timeout', copy)).toBe('dial tcp: timeout');
  });

  it.each([
    ['English', registerProfilesEn.errors],
    ['Korean', registerProfilesKo.errors],
  ])('shows the unmatched DNs in %s', (_locale, errors) => {
    const message = formatRegisterProfileError(new Error('register_profile_unmatched: 0201, 0202 (+3)'), errors);
    expect(message).toContain('0201, 0202 (+3)');
    expect(message).not.toContain('{dns}');
    expect(message).not.toContain('register_profile');
  });
});
