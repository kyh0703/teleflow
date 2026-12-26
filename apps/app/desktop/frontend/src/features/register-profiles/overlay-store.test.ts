import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workspaceQuery } from '@/features/workspaces/initialize';
import queryClient from '@/lib/query-client';
import {
  appliedRegisterProfile,
  fetchRegisterOverlay,
  pinRegisterProfile,
  setDefaultRegisterProfile,
  useRegisterOverlay,
} from './overlay-store';
import type { RegisterProfile } from './types';

const backend = vi.hoisted(() => ({ selection: vi.fn(), setDefault: vi.fn(), pin: vi.fn() }));

vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({
  GetRegisterSelection: backend.selection,
  SetRegisterDefault: backend.setDefault,
  PinRegisterProfile: backend.pin,
}));

const overlayKey = ['register-profiles', 'workspace-a', 'overlay'];

function profile(id: string): RegisterProfile {
  return { id, revision: `${id}-r1`, name: id, hasDefault: false, defaultAuthId: '', dnCount: 1 };
}

const lab = profile('lab');
const uat = profile('uat');

beforeEach(() => {
  backend.selection.mockReset().mockResolvedValue({ defaultProfileId: '', pins: {} });
  backend.setDefault.mockReset().mockResolvedValue(undefined);
  backend.pin.mockReset().mockResolvedValue(undefined);
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
});

afterEach(() => vi.unstubAllGlobals());

describe('appliedRegisterProfile', () => {
  it('prefers the profile chosen for the scenario over the workspace default', () => {
    const overlay = { defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } };
    expect(appliedRegisterProfile([lab, uat], 'scenario-1', overlay)).toBe(uat);
    expect(appliedRegisterProfile([lab, uat], 'scenario-2', overlay)).toBe(lab);
  });

  it('uses the only profile when nothing is chosen or set as default', () => {
    expect(appliedRegisterProfile([lab], 'scenario-1', { pins: {} })).toBe(lab);
  });

  it('applies nothing when several profiles exist and none is chosen', () => {
    expect(appliedRegisterProfile([lab, uat], 'scenario-1', { pins: {} })).toBeUndefined();
    expect(appliedRegisterProfile([], 'scenario-1', { pins: {} })).toBeUndefined();
  });

  it('ignores a choice or default that points at a missing profile', () => {
    const danglingChoice = { defaultProfileId: 'uat', pins: { 'scenario-1': 'deleted' } };
    expect(appliedRegisterProfile([lab, uat], 'scenario-1', danglingChoice)).toBe(uat);
    const danglingBoth = { defaultProfileId: 'deleted-too', pins: { 'scenario-1': 'deleted' } };
    expect(appliedRegisterProfile([lab], 'scenario-1', danglingBoth)).toBe(lab);
    expect(appliedRegisterProfile([lab, uat], 'scenario-1', danglingBoth)).toBeUndefined();
  });
});

describe('fetchRegisterOverlay', () => {
  it('asks the backend every time and replaces the cached selection', async () => {
    queryClient.setQueryData(overlayKey, { pins: { 'scenario-9': 'old' } });
    backend.selection
      .mockResolvedValueOnce({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } })
      .mockResolvedValueOnce({ defaultProfileId: 'uat', pins: { 'scenario-1': 'uat', 'scenario-2': 'lab' } });

    await expect(fetchRegisterOverlay()).resolves.toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    await expect(fetchRegisterOverlay()).resolves.toEqual({
      defaultProfileId: 'uat',
      pins: { 'scenario-1': 'uat', 'scenario-2': 'lab' },
    });

    expect(backend.selection.mock.calls).toEqual([['workspace-a'], ['workspace-a']]);
    expect(queryClient.getQueryData(overlayKey)).toEqual({
      defaultProfileId: 'uat',
      pins: { 'scenario-1': 'uat', 'scenario-2': 'lab' },
    });
  });

  it('reads an empty backend default as no default', async () => {
    backend.selection.mockResolvedValue({ defaultProfileId: '', pins: { 'scenario-1': 'uat' } });

    const overlay = await fetchRegisterOverlay();

    expect(overlay).toStrictEqual({ pins: { 'scenario-1': 'uat' } });
    expect(appliedRegisterProfile([lab, uat], 'scenario-2', overlay)).toBeUndefined();
  });

  it.each([
    ['no selection', undefined],
    ['a selection without pins', { defaultProfileId: 'lab' }],
    ['a selection without the default field', { pins: {} }],
    ['a numeric default', { defaultProfileId: 7, pins: {} }],
    ['pins as a list', { defaultProfileId: '', pins: ['lab'] }],
    ['a pin that is not a profile ID', { defaultProfileId: '', pins: { 'scenario-1': 7 } }],
  ])('rejects %s and keeps the cached selection', async (_name, response) => {
    queryClient.setQueryData(overlayKey, { defaultProfileId: 'lab', pins: {} });
    backend.selection.mockResolvedValue(response);

    await expect(fetchRegisterOverlay()).rejects.toThrow();

    expect(queryClient.getQueryData(overlayKey)).toEqual({ defaultProfileId: 'lab', pins: {} });
  });

  it('passes on the backend error instead of answering with an empty selection', async () => {
    backend.selection.mockRejectedValue(new Error('register_profile_unavailable'));

    await expect(fetchRegisterOverlay()).rejects.toThrow('register_profile_unavailable');
  });

  it('does not take a selection that an older version left in localStorage', async () => {
    const getItem = vi.fn(() => JSON.stringify({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } }));
    vi.stubGlobal('localStorage', { getItem, setItem: vi.fn(), removeItem: vi.fn() });

    await expect(fetchRegisterOverlay()).resolves.toEqual({ pins: {} });
  });
});

describe('useRegisterOverlay', () => {
  it('loads the selection of the active workspace only', async () => {
    queryClient.setQueryData(['register-profiles', 'workspace-b', 'overlay'], { defaultProfileId: 'customer', pins: {} });
    backend.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });

    const { result } = renderHook(() => useRegisterOverlay());

    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.data).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } }));
    expect(backend.selection.mock.calls).toEqual([['workspace-a']]);
  });

  it('shows no selection while another workspace is loading', async () => {
    backend.selection.mockResolvedValueOnce({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    const { result } = renderHook(() => useRegisterOverlay());
    await waitFor(() => expect(result.current.data).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } }));

    backend.selection.mockReturnValueOnce(Promise.withResolvers<unknown>().promise);
    act(() => {
      queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-b', workspaces: [] });
    });

    await waitFor(() => expect(backend.selection).toHaveBeenLastCalledWith('workspace-b'));
    expect(result.current.data).toBeUndefined();
    expect(result.current.isPending).toBe(true);
  });

  it('reports a selection the backend could not load', async () => {
    backend.selection.mockRejectedValue(new Error('register_profile_unavailable'));

    const { result } = renderHook(() => useRegisterOverlay());

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('register_profile_unavailable');
    expect(result.current.data).toBeUndefined();
  });
});

describe('setDefaultRegisterProfile', () => {
  it('stores the default in the backend and shows it to a mounted view', async () => {
    backend.selection.mockResolvedValue({ defaultProfileId: '', pins: { 'scenario-1': 'uat' } });
    const { result } = renderHook(() => useRegisterOverlay());
    await waitFor(() => expect(result.current.data).toEqual({ pins: { 'scenario-1': 'uat' } }));

    await act(() => setDefaultRegisterProfile('lab'));

    expect(backend.setDefault.mock.calls).toEqual([['workspace-a', 'lab']]);
    expect(queryClient.getQueryData(overlayKey)).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    await waitFor(() => expect(result.current.data).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } }));
  });

  it('rejects with the backend error and leaves the cached selection as it was', async () => {
    queryClient.setQueryData(overlayKey, { defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    backend.setDefault.mockRejectedValue(new Error('register_profile_changed'));

    await expect(setDefaultRegisterProfile('deleted')).rejects.toThrow('register_profile_changed');

    expect(queryClient.getQueryData(overlayKey)).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    expect(queryClient.isMutating()).toBe(0);
  });
});

describe('pinRegisterProfile', () => {
  it('pins a profile to one scenario and keeps the default and the other pins', async () => {
    backend.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-2': 'lab' } });
    const { result } = renderHook(() => useRegisterOverlay());
    await waitFor(() => expect(result.current.data).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-2': 'lab' } }));

    await act(() => pinRegisterProfile('scenario-1', 'uat'));

    expect(backend.pin.mock.calls).toEqual([['workspace-a', 'scenario-1', 'uat']]);
    const pinned = { defaultProfileId: 'lab', pins: { 'scenario-2': 'lab', 'scenario-1': 'uat' } };
    expect(queryClient.getQueryData(overlayKey)).toEqual(pinned);
    await waitFor(() => expect(result.current.data).toEqual(pinned));
  });

  it('moves a pin that the scenario already has', async () => {
    queryClient.setQueryData(overlayKey, { pins: { 'scenario-1': 'lab', 'scenario-2': 'lab' } });

    await pinRegisterProfile('scenario-1', 'uat');

    expect(queryClient.getQueryData(overlayKey)).toEqual({ pins: { 'scenario-1': 'uat', 'scenario-2': 'lab' } });
  });

  it('rejects with the backend error and leaves the cached selection as it was', async () => {
    queryClient.setQueryData(overlayKey, { defaultProfileId: 'lab', pins: { 'scenario-2': 'lab' } });
    backend.pin.mockRejectedValue(new Error('register_profile_invalid'));

    await expect(pinRegisterProfile('scenario-1', 'uat')).rejects.toThrow('register_profile_invalid');

    expect(queryClient.getQueryData(overlayKey)).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-2': 'lab' } });
    expect(queryClient.isMutating()).toBe(0);
  });
});

describe('a selection change next to other reads and writes', () => {
  it.each([
    ['the default', () => setDefaultRegisterProfile('lab'), backend.setDefault],
    ['a pin', () => pinRegisterProfile('scenario-1', 'lab'), backend.pin],
  ])('counts %s as a running write until the backend has stored it', async (_name, change, binding) => {
    let running = 0;
    binding.mockImplementation(async () => {
      running = queryClient.isMutating();
    });

    await change();

    expect(running).toBe(1);
    expect(queryClient.isMutating()).toBe(0);
  });

  it('keeps the change when a read that started before it answers afterwards', async () => {
    const { result } = renderHook(() => useRegisterOverlay());
    await waitFor(() => expect(result.current.data).toEqual({ pins: {} }));
    const earlier = Promise.withResolvers<unknown>();
    backend.selection.mockReturnValueOnce(earlier.promise);
    let reading = Promise.resolve();
    act(() => {
      reading = queryClient.refetchQueries({ queryKey: overlayKey });
    });
    expect(queryClient.isFetching({ queryKey: overlayKey })).toBe(1);

    await act(() => pinRegisterProfile('scenario-1', 'uat'));
    earlier.resolve({ defaultProfileId: '', pins: {} });
    await act(() => reading);

    expect(queryClient.getQueryData(overlayKey)).toEqual({ pins: { 'scenario-1': 'uat' } });
    expect(queryClient.isFetching({ queryKey: overlayKey })).toBe(0);
    await waitFor(() => expect(result.current.data).toEqual({ pins: { 'scenario-1': 'uat' } }));
  });

  it('makes a view whose selection failed to load read it again after a change', async () => {
    backend.selection.mockRejectedValueOnce(new Error('register_profile_unavailable'));
    const { result } = renderHook(() => useRegisterOverlay());
    await waitFor(() => expect(result.current.isError).toBe(true));
    backend.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });

    await act(() => setDefaultRegisterProfile('lab'));

    await waitFor(() => expect(result.current.data).toEqual({ defaultProfileId: 'lab', pins: {} }));
  });

  it('does not make up a selection when none was loaded', async () => {
    await pinRegisterProfile('scenario-1', 'uat');

    expect(backend.pin.mock.calls).toEqual([['workspace-a', 'scenario-1', 'uat']]);
    expect(queryClient.getQueryData(overlayKey)).toBeUndefined();
  });
});
