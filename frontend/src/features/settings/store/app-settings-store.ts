import { createPersistStore } from '@/lib/store';
import type { AppLocale } from '@/lib/i18n/types';
import {
  CreatePBXInstance,
  DeletePBXInstance,
  ListPBXInstances,
  UpdatePBXInstance,
} from '../../../../bindings/teleflow/internal/binding/settingsbinding';
import type { PBXInstanceDTO } from '../../../../bindings/teleflow/internal/binding/models';

export type SIPTransport = 'UDP' | 'TCP';

const LEGACY_PBX_IMPORT_BACKUP_KEY = 'teleflow-app-settings:legacy-pbx-import';

export interface PbxInstanceSettings {
  id: string;
  name: string;
  host: string;
  port: string;
  transport: SIPTransport;
  registerInterval: string;
}

interface AppSettingsStoreState {
  locale: AppLocale;
  pbxInstances: PbxInstanceSettings[];
  pbxInstancesLoaded: boolean;
  pbxInstancesLoadError: string | null;
  actions: {
    setLocale: (locale: AppLocale) => void;
    loadPbxInstances: () => Promise<void>;
    addPbxInstance: () => Promise<PbxInstanceSettings>;
    updatePbxInstance: (id: string, patch: Partial<Omit<PbxInstanceSettings, 'id'>>) => Promise<void>;
    removePbxInstance: (id: string) => Promise<void>;
  };
}

const pbxUpdateChains = new Map<string, Promise<void>>();

interface LegacyPersistedSettingsState {
  locale?: AppLocale;
  pbxInstances?: PbxInstanceSettings[];
  pbxHost?: string;
  pbxPort?: string;
  transport?: SIPTransport;
  registerInterval?: string;
  name?: string;
}

function normalizePbxInstance(
  instance: Partial<PbxInstanceSettings | PBXInstanceDTO> | undefined,
  index: number
): PbxInstanceSettings {
  return {
    id: instance?.id || '',
    name: instance?.name || `SIP ${index + 1}`,
    host: instance?.host || '',
    port: instance?.port || '5060',
    transport: instance?.transport === 'TCP' ? 'TCP' : 'UDP',
    registerInterval: instance?.registerInterval || '300',
  };
}

function hasLegacyFlatPbxValues(state: LegacyPersistedSettingsState): boolean {
  return Boolean(state.pbxHost || state.transport || state.pbxPort || state.name);
}

function normalizeLegacyFlatPbxInstance(state: LegacyPersistedSettingsState): PbxInstanceSettings {
  return normalizePbxInstance(
    {
      name: state.name ?? 'SIP 1',
      host: state.pbxHost ?? '',
      port: state.pbxPort ?? '5060',
      transport: state.transport ?? 'UDP',
      registerInterval: state.registerInterval ?? '300',
    },
    0
  );
}

function readLegacyPbxInstancesFromStorage(): PbxInstanceSettings[] {
  if (typeof localStorage === 'undefined') {
    return [];
  }

  try {
    const backup = localStorage.getItem(LEGACY_PBX_IMPORT_BACKUP_KEY);
    if (backup) {
      const parsedBackup = JSON.parse(backup) as PbxInstanceSettings[];
      return Array.isArray(parsedBackup)
        ? parsedBackup.map((instance, index) => normalizePbxInstance(instance, index))
        : [];
    }

    const raw = localStorage.getItem('teleflow-app-settings');
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw) as { state?: LegacyPersistedSettingsState };
    const state = parsed.state;
    if (!state) {
      return [];
    }

    const legacyInstances = state.pbxInstances;
    const instances = Array.isArray(legacyInstances)
      ? legacyInstances.map((instance, index) => normalizePbxInstance(instance, index))
      : hasLegacyFlatPbxValues(state)
        ? [normalizeLegacyFlatPbxInstance(state)]
        : [];

    if (instances.length > 0) {
      localStorage.setItem(LEGACY_PBX_IMPORT_BACKUP_KEY, JSON.stringify(instances));
    }

    return instances;
  } catch {
    return [];
  }
}

let pendingLegacyPbxInstances = readLegacyPbxInstancesFromStorage();

async function listBackendPbxInstances(): Promise<PbxInstanceSettings[]> {
  return (await ListPBXInstances()).map((instance, index) => normalizePbxInstance(instance, index));
}

function isSamePbxSettings(first: PbxInstanceSettings, second: PbxInstanceSettings): boolean {
  return (
    first.name === second.name &&
    first.host === second.host &&
    first.port === second.port &&
    first.transport === second.transport &&
    first.registerInterval === second.registerInterval
  );
}

function allLegacyInstancesImported(
  current: PbxInstanceSettings[],
  legacyInstances: PbxInstanceSettings[]
): boolean {
  return legacyInstances.every((legacyInstance) =>
    current.some((instance) => isSamePbxSettings(instance, legacyInstance))
  );
}

async function importLegacyPbxInstancesIfNeeded(current: PbxInstanceSettings[]) {
  const legacyInstances = pendingLegacyPbxInstances;
  if (legacyInstances.length === 0) {
    return current;
  }

  if (allLegacyInstancesImported(current, legacyInstances)) {
    pendingLegacyPbxInstances = [];
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LEGACY_PBX_IMPORT_BACKUP_KEY);
    }
    return current;
  }

  const imported: PbxInstanceSettings[] = [...current];
  for (const legacyInstance of legacyInstances) {
    if (imported.some((instance) => isSamePbxSettings(instance, legacyInstance))) {
      continue;
    }

    let created: PBXInstanceDTO | null = null;
    try {
      created = await CreatePBXInstance();
      if (!created) {
        throw new Error('Failed to create PBX setting for legacy import');
      }

      const updated = await UpdatePBXInstance({
        ...created,
        name: legacyInstance.name,
        host: legacyInstance.host,
        port: legacyInstance.port,
        transport: legacyInstance.transport,
        registerInterval: legacyInstance.registerInterval,
      });
      if (!updated) {
        throw new Error('Failed to update PBX setting for legacy import');
      }

      imported.push(normalizePbxInstance(updated, imported.length));
    } catch (error) {
      if (created?.id) {
        await DeletePBXInstance(created.id).catch(() => undefined);
      }
      throw error;
    }
  }

  pendingLegacyPbxInstances = [];
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(LEGACY_PBX_IMPORT_BACKUP_KEY);
  }
  return imported;
}

function toDTO(instance: PbxInstanceSettings): PBXInstanceDTO {
  return {
    id: instance.id,
    name: instance.name,
    host: instance.host,
    port: instance.port,
    transport: instance.transport,
    registerInterval: instance.registerInterval,
  } as PBXInstanceDTO;
}

function hasSameWritableFields(first: PbxInstanceSettings, second: PbxInstanceSettings): boolean {
  return isSamePbxSettings(first, second);
}

export const useAppSettingsStore = createPersistStore<AppSettingsStoreState>(
  (set, get) => ({
    locale: 'en',
    pbxInstances: [],
    pbxInstancesLoaded: false,
    pbxInstancesLoadError: null,
    actions: {
      setLocale: (locale) => {
        set((state) => {
          state.locale = locale;
        });
      },
      loadPbxInstances: async () => {
        set((state) => {
          state.pbxInstancesLoaded = false;
          state.pbxInstancesLoadError = null;
        });
        try {
          const loaded = await listBackendPbxInstances();
          const instances = await importLegacyPbxInstancesIfNeeded(loaded);
          set((state) => {
            state.pbxInstances = instances;
            state.pbxInstancesLoaded = true;
            state.pbxInstancesLoadError = null;
          });
        } catch (error) {
          set((state) => {
            state.pbxInstances = [];
            state.pbxInstancesLoaded = false;
            state.pbxInstancesLoadError =
              error instanceof Error && error.message ? error.message : String(error);
          });
          throw error;
        }
      },
      addPbxInstance: async () => {
        const created = await CreatePBXInstance();
        if (!created) {
          throw new Error('Failed to create PBX setting');
        }
        const instance = normalizePbxInstance(created, get().pbxInstances.length);
        set((state) => {
          state.pbxInstances.push(instance);
        });
        return instance;
      },
      updatePbxInstance: async (id, patch) => {
        const current = get().pbxInstances.find((instance) => instance.id === id);
        if (!current) {
          return;
        }

        const next = normalizePbxInstance({ ...current, ...patch }, 0);
        set((state) => {
          const target = state.pbxInstances.find(
            (instance: PbxInstanceSettings) => instance.id === id
          );
          if (target) {
            Object.assign(target, next);
          }
        });

        const previousWrite = pbxUpdateChains.get(id) ?? Promise.resolve();
        const currentWrite = previousWrite
          .catch(() => undefined)
          .then(async () => {
            const snapshot = get().pbxInstances.find((instance) => instance.id === id);
            if (!snapshot) {
              return;
            }

            const updated = await UpdatePBXInstance(toDTO(snapshot));
            if (!updated) {
              throw new Error('Failed to update PBX setting');
            }

            const normalized = normalizePbxInstance(updated, 0);
            set((state) => {
              const target = state.pbxInstances.find(
                (instance: PbxInstanceSettings) => instance.id === id
              );
              if (target && hasSameWritableFields(target, snapshot)) {
                Object.assign(target, normalized);
              }
            });
          });

        pbxUpdateChains.set(id, currentWrite);
        try {
          await currentWrite;
        } catch (error) {
          try {
            const loaded = await listBackendPbxInstances();
            set((state) => {
              state.pbxInstances = loaded;
              state.pbxInstancesLoaded = true;
              state.pbxInstancesLoadError = null;
            });
          } catch {
            set((state) => {
              const target = state.pbxInstances.find(
                (instance: PbxInstanceSettings) => instance.id === id
              );
              if (target) {
                Object.assign(target, current);
              }
            });
          }
          throw error;
        } finally {
          if (pbxUpdateChains.get(id) === currentWrite) {
            pbxUpdateChains.delete(id);
          }
        }
      },
      removePbxInstance: async (id) => {
        await DeletePBXInstance(id);
        set((state) => {
          state.pbxInstances = state.pbxInstances.filter(
            (instance: PbxInstanceSettings) => instance.id !== id
          );
        });
      },
    },
  }),
  {
    name: 'teleflow-app-settings',
    version: 2,
    migrate: (persistedState, version) => {
      const state = (persistedState ?? {}) as LegacyPersistedSettingsState;

      if (version === 0 && !Array.isArray(state.pbxInstances)) {
        return {
          locale: state.locale === 'ko' ? 'ko' : 'en',
          pbxInstances: [],
          pbxInstancesLoaded: false,
          pbxInstancesLoadError: null,
        } satisfies Partial<AppSettingsStoreState>;
      }

      return {
        locale: state.locale === 'ko' ? 'ko' : 'en',
        pbxInstances: [],
        pbxInstancesLoaded: false,
        pbxInstancesLoadError: null,
      } satisfies Partial<AppSettingsStoreState>;
    },
    partialize: (state) => ({
      locale: state.locale,
    }),
  }
);

export const useAppLocale = () =>
  useAppSettingsStore((state) => state.locale);

export const usePbxInstances = () =>
  useAppSettingsStore((state) => state.pbxInstances);

export const usePbxSettingsLoaded = () =>
  useAppSettingsStore((state) => state.pbxInstancesLoaded);

export const usePbxSettingsLoadError = () =>
  useAppSettingsStore((state) => state.pbxInstancesLoadError);

export const useAppSettingsActions = () =>
  useAppSettingsStore((state) => state.actions);
