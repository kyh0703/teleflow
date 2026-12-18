import { Events } from '@wailsio/runtime';
import { useState } from 'react';
import { z } from 'zod';
import { shallow } from 'zustand/shallow';
import { runTransientMutation } from '@/lib/query-client';
import { GetPBXProfiles, SavePBXProfiles } from '../../../../bindings/teleflow/apps/app/desktop/app';
import { createPbxSettingsSchema } from '../pbx-settings-schema';
import { isSecureSipTransport, isWebSocketTransport } from '../pbx-profile';
import {
  editPbxInstance, normalizePbxInstance, useAppSettingsStore, usePbxInstances,
  type PbxCatalog, type PbxInstanceSettings,
} from './app-settings-store';

const profileSchema = createPbxSettingsSchema().safeExtend({ id: z.string().regex(/\S/) }).strict().refine(profile =>
  (isWebSocketTransport(profile.transport) || !profile.wsPath) &&
  (isSecureSipTransport(profile.transport) || !(profile.tlsCertFile || profile.tlsKeyFile || profile.tlsCaFile || profile.tlsServerName || profile.srtp)) &&
  !Object.values(profile).some(value => typeof value === 'string' && value.includes('-----BEGIN '))
);
const profilesSchema = z.array(profileSchema).refine(profiles => new Set(profiles.map(profile => profile.id)).size === profiles.length);
const conflict = 'PBX profiles changed';

function readProfiles(revision: string, current: PbxInstanceSettings[]) {
  if (typeof revision !== 'string') throw new Error('Invalid PBX profiles');
  const profiles = profilesSchema.parse(JSON.parse(revision));
  const existing = new Map(current.map(profile => [profile.id, profile]));
  for (const [index, profile] of profiles.entries()) {
    const previous = existing.get(profile.id);
    if (previous && shallow(profile, previous)) profiles[index] = previous;
  }
  return shallow(profiles, current) ? current : profiles;
}

export function listenPbxProfiles(workspaceID: string) {
  const initial = useAppSettingsStore.getState();
  let catalog: PbxCatalog = {
    localProfiles: initial.pbxCatalog?.localProfiles ?? initial.pbxInstances,
    phase: 'loading', reload, save,
  };
  let request = 0;
  let refreshAfterSave = false;

  function update(
    change: Partial<PbxCatalog>,
    pbxInstances = useAppSettingsStore.getState().pbxInstances,
    seeded = useAppSettingsStore.getState().pbxDefaultSeeded,
  ) {
    catalog = { ...catalog, ...change };
    useAppSettingsStore.setState({ pbxCatalog: catalog, pbxInstances, pbxDefaultSeeded: seeded });
  }

  async function reload() {
    if (catalog.phase === 'saving') {
      refreshAfterSave = true;
      return;
    }
    const id = ++request;
    if (catalog.phase === 'error') update({ phase: 'loading' });
    try {
      const revision = await GetPBXProfiles(workspaceID);
      if (request !== id || (catalog.phase === 'ready' && revision === catalog.revision)) return;
      const state = useAppSettingsStore.getState();
      if (revision === '' && !catalog.localProfiles.length && !state.pbxDefaultSeeded) {
        const profile = normalizePbxInstance(
          { name: 'Local PBX', host: 'localhost', port: '5060', transport: 'UDP', registerInterval: '300' }, 0,
        );
        update({ phase: 'ready', revision, localProfiles: [profile] }, [profile], true);
        return;
      }
      const profiles = revision === ''
        ? (catalog.localProfiles.length ? catalog.localProfiles : state.pbxInstances)
        : readProfiles(revision, state.pbxInstances);
      update({ phase: 'ready', revision }, profiles);
    } catch {
      if (request === id) update({ phase: 'error' });
    }
  }

  async function save(previous: string, profiles: PbxInstanceSettings[], publish: boolean) {
    if (catalog.phase !== 'ready' || previous !== catalog.revision) throw new Error(conflict);
    if (previous === '' && catalog.localProfiles.length && !publish) {
      update({ localProfiles: profiles }, profiles, true);
      return profiles;
    }
    const payload = JSON.stringify(profilesSchema.parse(profiles));
    const id = ++request;
    update({ phase: 'saving' });
    try {
      const revision = await runTransientMutation(['pbx-profiles', workspaceID], () => SavePBXProfiles(workspaceID, previous, payload));
      if (request !== id) throw new Error(conflict);
      const saved = readProfiles(revision, useAppSettingsStore.getState().pbxInstances);
      update({ phase: 'ready', revision, localProfiles: previous === '' ? [] : catalog.localProfiles }, saved, true);
      return saved;
    } catch (error) {
      if (request === id) {
        update({ phase: 'ready' });
        if (String(error).includes(conflict)) refreshAfterSave = true;
      }
      throw error;
    } finally {
      if (request === id && refreshAfterSave) {
        refreshAfterSave = false;
        void reload();
      }
    }
  }

  update({}, []);
  const unsubscribe = Events.On('workspace:pbx-profiles', ({ data }) => {
    if (data === workspaceID) void reload();
  });
  void reload();
  return () => {
    ++request;
    unsubscribe();
  };
}

export function usePbxCatalog() {
  const catalog = useAppSettingsStore(state => state.pbxCatalog);
  const profiles = usePbxInstances();
  const [error, setError] = useState<'conflict' | 'saveFailed'>();

  async function commit(next: PbxInstanceSettings[], publish = false) {
    if (catalog?.revision === undefined) return;
    setError(undefined);
    try {
      return await catalog.save(catalog.revision, next, publish);
    } catch (cause) {
      setError(String(cause).includes(conflict) ? 'conflict' : 'saveFailed');
    }
  }

  return {
    phase: catalog?.phase ?? 'loading',
    local: catalog?.revision === '' && profiles.length > 0,
    inactiveLocal: !!catalog?.revision && catalog.localProfiles.length > 0,
    error,
    reload: catalog?.reload,
    publish: () => commit(profiles, true),
    addPbxInstance: async (values: Omit<PbxInstanceSettings, 'id'>) => {
      const instance = normalizePbxInstance(values, profiles.length);
      const saved = await commit([...profiles, instance]);
      return saved?.find(item => item.id === instance.id);
    },
    updatePbxInstance: async (id: string, values: Omit<PbxInstanceSettings, 'id'>) => {
      const saved = await commit(editPbxInstance(profiles, id, values));
      return saved?.find(item => item.id === id);
    },
    removePbxInstance: (id: string) => commit(profiles.filter(profile => profile.id !== id)),
  };
}
