import { act, cleanup, renderHook } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { useAppSettingsStore, usePbxInstances } from './app-settings-store';
import { listenPbxProfiles, usePbxCatalog } from './pbx-catalog';

const api = vi.hoisted(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  });
  return {
    GetPBXProfiles: vi.fn<(workspace: string) => Promise<string>>(),
    SavePBXProfiles: vi.fn<(workspace: string, previous: string, profiles: string) => Promise<string>>(),
  };
});
vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => api);

const workspace = '67c03def-80d7-4880-a985-3469c074cd59';
const primary = { id: 'a', name: 'Primary', host: 'primary.test', port: '5060', transport: 'UDP', registerInterval: '300' } as const;
const backup = { ...primary, id: 'b', name: 'Backup', host: 'backup.test' };
const original = JSON.stringify([primary, backup], null, 2);
let stop: (() => void) | undefined;

async function start() {
  await act(async () => { stop = listenPbxProfiles(workspace); });
  return renderHook(() => ({ profiles: usePbxInstances(), catalog: usePbxCatalog() })).result;
}

async function changed(data: unknown = workspace) {
  const bridge = window as Window & { _wails?: { dispatchWailsEvent(event: { name: string; data: unknown }): void } };
  const runtime = bridge._wails;
  if (!runtime) throw new Error('Wails runtime not initialized');
  await act(async () => runtime.dispatchWailsEvent({ name: 'workspace:pbx-profiles', data }));
}

afterEach(() => {
  cleanup();
  stop?.();
  useAppSettingsStore.setState(useAppSettingsStore.getInitialState(), true);
  useAppSettingsStore.persist.clearStorage();
  api.GetPBXProfiles.mockReset();
  api.SavePBXProfiles.mockReset();
});
afterAll(() => vi.unstubAllGlobals());

describe('Workspace PBX profiles', () => {
  it('updates open selectors only for this workspace and preserves profiles that did not change', async () => {
    api.GetPBXProfiles.mockResolvedValueOnce(original);
    const view = await start();
    const first = view.current.profiles;
    expect(first).toEqual([primary, backup]);
    const newer = { ...primary, host: 'changed.test' };
    api.GetPBXProfiles.mockResolvedValue(JSON.stringify([newer, backup]));
    await changed('default');
    expect(view.current.profiles).toBe(first);
    await changed();
    expect(view.current.profiles[0]).toEqual(newer);
    expect(view.current.profiles[1]).toBe(first[1]);
    expect(first[0].host).toBe('primary.test');
    const refreshed = view.current.profiles;
    await changed();
    expect(view.current.profiles).toBe(refreshed);
    expect(api.SavePBXProfiles).not.toHaveBeenCalled();
  });

  it('never shows stale local profiles during startup or after a last deletion, even if an older read finishes later', async () => {
    useAppSettingsStore.getState().actions.addPbxInstance({ host: 'local.test' });
    const pending = Promise.withResolvers<string>();
    api.GetPBXProfiles.mockReturnValueOnce(pending.promise).mockResolvedValue('[]');
    const view = await start();
    expect(view.current.profiles).toEqual([]);
    await changed();
    await act(async () => pending.resolve(original));
    await act(async () => { await useAppSettingsStore.persist.rehydrate(); });
    expect(view.current.profiles).toEqual([]);
    expect(view.current.catalog.local).toBe(false);
    expect(localStorage.getItem('teleflow-app-settings')).toContain('local.test');
    expect(api.SavePBXProfiles).not.toHaveBeenCalled();
  });

  it('offers one localhost PBX profile by default when the workspace has no saved profiles', async () => {
    api.GetPBXProfiles.mockResolvedValue('');
    const view = await start();
    expect(view.current.catalog.phase).toBe('ready');
    expect(view.current.profiles).toEqual([
      expect.objectContaining({ name: 'Local PBX', host: 'localhost', port: '5060', transport: 'UDP', registerInterval: '300' }),
    ]);
    expect(view.current.catalog.local).toBe(true);
    expect(api.SavePBXProfiles).not.toHaveBeenCalled();
  });

  it('keeps local edits private until publication and removes only the published local copy', async () => {
    useAppSettingsStore.setState({ pbxInstances: [primary] });
    api.GetPBXProfiles.mockResolvedValue('');
    api.SavePBXProfiles.mockImplementation(async (_, __, profiles) => profiles);
    const view = await start();
    await act(async () => { await view.current.catalog.updatePbxInstance(primary.id, { ...primary, host: 'new.test' }); });
    await act(async () => { await view.current.catalog.addPbxInstance(backup); });
    expect(api.SavePBXProfiles).not.toHaveBeenCalled();
    expect(localStorage.getItem('teleflow-app-settings')).toContain('new.test');
    await act(async () => { await view.current.catalog.publish(); });
    expect(api.SavePBXProfiles).toHaveBeenCalledWith(workspace, '', expect.stringContaining('new.test'));
    expect(view.current.profiles.map(profile => profile.host)).toEqual(['new.test', 'backup.test']);
    expect(localStorage.getItem('teleflow-app-settings')).not.toContain('new.test');
  });

  it('refuses an edit opened before an external update without rebasing it on the new endpoint', async () => {
    api.GetPBXProfiles.mockResolvedValueOnce(original).mockResolvedValue(JSON.stringify([backup]));
    const view = await start();
    const editor = view.current.catalog;
    await changed();
    await act(async () => { await editor.updatePbxInstance(primary.id, { ...primary, name: 'Edited' }); });
    expect(view.current.catalog.error).toBe('conflict');
    expect(view.current.profiles).toEqual([backup]);
    expect(api.SavePBXProfiles).not.toHaveBeenCalled();
  });

  it('uses the exact server revision and reloads after a rejected delete without replaying it', async () => {
    api.GetPBXProfiles.mockResolvedValueOnce(original).mockResolvedValue(JSON.stringify([primary]));
    api.SavePBXProfiles.mockRejectedValueOnce(new Error('PBX profiles changed; reload before saving'));
    const view = await start();
    await act(async () => { await view.current.catalog.removePbxInstance(primary.id); });
    expect(api.SavePBXProfiles).toHaveBeenCalledExactlyOnceWith(workspace, original, expect.any(String));
    expect(JSON.parse(api.SavePBXProfiles.mock.calls[0][2])).toEqual([backup]);
    expect(view.current.catalog.error).toBe('conflict');
    expect(view.current.profiles).toEqual([primary]);
    api.SavePBXProfiles.mockResolvedValueOnce('[]');
    await act(async () => { await view.current.catalog.removePbxInstance(primary.id); });
    expect(api.SavePBXProfiles).toHaveBeenLastCalledWith(workspace, JSON.stringify([primary]), '[]');
    expect(view.current.profiles).toEqual([]);
    expect(view.current.catalog.error).toBeUndefined();
  });

  it('refreshes a change signalled during a save without letting its late response win', async () => {
    const saving = Promise.withResolvers<string>();
    api.GetPBXProfiles.mockResolvedValueOnce(original).mockResolvedValue('[]');
    api.SavePBXProfiles.mockReturnValueOnce(saving.promise);
    const view = await start();
    let done: Promise<unknown>;
    await act(async () => { done = view.current.catalog.removePbxInstance(primary.id); });
    expect(view.current.profiles).toEqual([primary, backup]);
    await changed();
    await act(async () => {
      saving.resolve(JSON.stringify([backup]));
      await done;
    });
    expect(view.current.profiles).toEqual([]);
  });

  it.each(['null', '[', JSON.stringify([primary, primary]), JSON.stringify([{ ...primary, port: '0' }]),
    JSON.stringify([{ ...primary, authPassword: 'secret' }]), JSON.stringify([{ ...primary, registrationPolicy: 'unknown' }]),
  ])('rejects an invalid catalog and allows a clean retry: %s', async invalid => {
    api.GetPBXProfiles.mockResolvedValueOnce(invalid).mockResolvedValue(original);
    const view = await start();
    expect(view.current.catalog.phase).toBe('error');
    expect(view.current.profiles).toEqual([]);
    await act(async () => { view.current.catalog.reload?.(); });
    expect(view.current.profiles).toEqual([primary, backup]);
    expect(api.SavePBXProfiles).not.toHaveBeenCalled();
  });
});
