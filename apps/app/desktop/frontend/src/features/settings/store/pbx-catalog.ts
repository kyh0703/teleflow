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
  let catalog: PbxCatalog = { phase: 'loading', reload, save };
  let request = 0;
  let refreshAfterSave = false;
  let saveInFlight = false;

  function update(
    change: Partial<PbxCatalog>,
    pbxInstances = useAppSettingsStore.getState().pbxInstances,
    seeded = useAppSettingsStore.getState().pbxDefaultSeeded,
  ) {
    catalog = { ...catalog, ...change };
    useAppSettingsStore.setState({ pbxCatalog: catalog, pbxInstances, pbxDefaultSeeded: seeded });
  }

  async function reload() {
    if (saveInFlight || catalog.phase === 'saving') {
      refreshAfterSave = true;
      return;
    }
    const id = ++request;
    if (catalog.phase === 'error') update({ phase: 'loading' });
    try {
      const revision = await GetPBXProfiles(workspaceID);
      if (request !== id || (catalog.phase === 'ready' && revision === catalog.revision)) return;
      const state = useAppSettingsStore.getState();
      if (revision === '') {
        if (!state.localPbxProfiles.length && !state.pbxDefaultSeeded) {
          const profile = normalizePbxInstance(
            { name: 'Local PBX', host: 'localhost', port: '5060', transport: 'UDP', registerInterval: '300' }, 0,
          );
          useAppSettingsStore.setState({ localPbxProfiles: [profile] });
          update({ phase: 'ready', revision }, [profile], true);
          return;
        }
        update({ phase: 'ready', revision }, state.localPbxProfiles);
        return;
      }
      update({ phase: 'ready', revision }, readProfiles(revision, state.pbxInstances));
    } catch {
      if (request === id) update({ phase: 'error' });
    }
  }

  async function save(previous: string, profiles: PbxInstanceSettings[], publish = false, quiet = false) {
    if (catalog.phase !== 'ready' || previous !== catalog.revision) throw new Error(conflict);
    if (previous === '' && !publish && useAppSettingsStore.getState().localPbxPrivate) {
      useAppSettingsStore.setState({ localPbxProfiles: profiles, pbxInstances: profiles, pbxDefaultSeeded: true });
      return profiles;
    }
    const payload = JSON.stringify(profilesSchema.parse(profiles));
    const id = ++request;
    saveInFlight = true;
    if (!quiet) update({ phase: 'saving' });
    try {
      const revision = await runTransientMutation(['pbx-profiles', workspaceID], () => SavePBXProfiles(workspaceID, previous, payload));
      if (request !== id) throw new Error(conflict);
      const saved = readProfiles(revision, useAppSettingsStore.getState().pbxInstances);
      update({ phase: 'ready', revision }, saved, true);
      return saved;
    } catch (error) {
      if (request === id) {
        if (!quiet) update({ phase: 'ready' });
        if (String(error).includes(conflict)) refreshAfterSave = true;
      }
      throw error;
    } finally {
      saveInFlight = false;
      if (refreshAfterSave) {
        refreshAfterSave = false;
        void reload();
      }
    }
  }

  update({}, useAppSettingsStore.getState().pbxInstances);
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

  async function commit(next: PbxInstanceSettings[], publish = false, quiet = false) {
    if (catalog?.revision === undefined) return;
    setError(undefined);
    try {
      return await catalog.save(catalog.revision, next, publish, quiet);
    } catch (cause) {
      setError(String(cause).includes(conflict) ? 'conflict' : 'saveFailed');
    }
  }

  return {
    phase: catalog?.phase ?? 'loading',
    error,
    reload: catalog?.reload,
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
    setMonitorEnabled: async (id: string, enabled: boolean) => {
      const currentProfiles = useAppSettingsStore.getState().pbxInstances;
      const target = currentProfiles.find(profile => profile.id === id);
      if (!target || catalog?.revision === undefined) return;
      const next = currentProfiles.map(profile => profile.id === id
        ? { ...target, monitorEnabled: enabled ? true : undefined }
        : profile);
      useAppSettingsStore.setState({ pbxInstances: next });
      const saved = await commit(next, false, true);
      if (!saved) {
        const current = useAppSettingsStore.getState().pbxInstances;
        const reverted = current.map(profile => profile.id === id ? target : profile);
        useAppSettingsStore.setState({ pbxInstances: reverted });
        return false;
      }
      return true;
    },
  };
}
