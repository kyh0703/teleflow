import { produce } from 'immer';
import { createPersistStore } from '@/lib/store';
import type { AppLocale } from '@/lib/i18n/types';
import {
  getPbxNatSettings,
  getPbxPort,
  getPbxSecuritySettings,
  getPbxWebSocketPath,
  type REGISTRATION_POLICIES,
  SIP_TRANSPORTS,
  type PbxNatSettings,
  type PbxSecuritySettings,
} from '../pbx-profile';

export type SIPTransport = (typeof SIP_TRANSPORTS)[number];

export interface PbxInstanceSettings extends PbxSecuritySettings, PbxNatSettings {
  id: string;
  name: string;
  host: string;
  port: string;
  transport: SIPTransport;
  wsPath?: string;
  registerInterval: string;
  registrationPolicy?: (typeof REGISTRATION_POLICIES)[number];
  secondaryId?: string;
  manualFailback?: boolean;
}

export interface PbxCatalog {
  revision?: string;
  phase: 'loading' | 'ready' | 'saving' | 'error';
  reload: () => void;
  save: (previous: string, profiles: PbxInstanceSettings[], publish?: boolean, quiet?: boolean) => Promise<PbxInstanceSettings[]>;
}

interface AppSettingsStoreState {
  locale: AppLocale;
  pbxInstances: PbxInstanceSettings[];
  localPbxProfiles: PbxInstanceSettings[];
  localPbxPrivate: boolean;
  pbxDefaultSeeded: boolean;
  pbxCatalog?: PbxCatalog;
  actions: {
    setLocale: (locale: AppLocale) => void;
    addPbxInstance: (
      initialValues?: Partial<Omit<PbxInstanceSettings, 'id'>>
    ) => PbxInstanceSettings;
    updatePbxInstance: (id: string, patch: Partial<Omit<PbxInstanceSettings, 'id'>>) => void;
  };
}

function createId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `pbx-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizePbxInstance(
  instance: Partial<PbxInstanceSettings> | undefined,
  index: number
): PbxInstanceSettings {
  const requestedTransport = instance?.transport?.trim().toUpperCase();
  const transport = SIP_TRANSPORTS.find((option) => option === requestedTransport) ?? 'UDP';
  return {
    id: instance?.id || createId(),
    name: instance?.name || `SIP ${index + 1}`,
    host: instance?.host || '',
    port: getPbxPort(instance?.port, transport),
    transport,
    wsPath: getPbxWebSocketPath(instance?.wsPath, transport),
    registerInterval: instance?.registerInterval || '300',
    ...(instance?.registrationPolicy !== undefined && { registrationPolicy: instance.registrationPolicy }),
    ...(instance?.registrationPolicy !== 'single' && instance?.secondaryId !== undefined && {
      secondaryId: instance.secondaryId, manualFailback: instance.manualFailback === true,
    }),
    ...getPbxSecuritySettings(transport, instance ?? {}),
    ...getPbxNatSettings(instance ?? {}),
  };
}

export function editPbxInstance(
  profiles: PbxInstanceSettings[], id: string, patch: Partial<Omit<PbxInstanceSettings, 'id'>>
) {
  return produce(profiles, draft => {
    const target = draft.find(instance => instance.id === id);
    if (!target) return;

    const { transport, host, port, wsPath } = target;
    Object.assign(target, patch);
    const legacy = target as PbxInstanceSettings & { monitorEnabled?: boolean; srtp?: boolean };
    delete legacy.monitorEnabled;
    delete legacy.srtp;
    if (target.registrationPolicy === 'single') {
      delete target.secondaryId;
      delete target.manualFailback;
    }
    target.port = getPbxPort(target.port, target.transport, patch.port === undefined ? transport : undefined);
    target.wsPath = getPbxWebSocketPath(target.wsPath, target.transport);
    Object.assign(target, getPbxSecuritySettings(target.transport, target));
    Object.assign(target, getPbxNatSettings(target));
    if (host !== target.host || port !== target.port || wsPath !== target.wsPath || transport !== target.transport) {
      for (const profile of draft) {
        if (profile.secondaryId === id) delete profile.secondaryId;
      }
    }
  });
}

export const useAppSettingsStore = createPersistStore<AppSettingsStoreState>(
  (set, get) => ({
    locale: 'en',
    pbxInstances: [],
    localPbxProfiles: [],
    localPbxPrivate: false,
    pbxDefaultSeeded: false,
    actions: {
      setLocale: (locale) => {
        set((state) => {
          state.locale = locale;
        });
      },
      addPbxInstance: (initialValues) => {
        const index = get().localPbxProfiles.length;
        const instance = normalizePbxInstance(initialValues, index);

        set((state) => {
          state.localPbxProfiles.push(instance);
          state.localPbxPrivate = true;
          if (state.pbxCatalog?.revision === undefined || state.pbxCatalog.revision === '') {
            state.pbxInstances = state.localPbxProfiles;
          }
        });

        return instance;
      },
      updatePbxInstance: (id, patch) => {
        set((state) => {
          state.localPbxProfiles = editPbxInstance(state.localPbxProfiles, id, patch);
          state.localPbxPrivate = true;
          if (state.pbxCatalog?.revision === undefined || state.pbxCatalog.revision === '') {
            state.pbxInstances = editPbxInstance(state.pbxInstances, id, patch);
          }
        });
      },
    },
  }),
  {
    name: 'teleflow-app-settings',
    version: 2,
    migrate: (persistedState, version) => {
      const state = (persistedState ?? {}) as {
        locale?: AppLocale;
        pbxInstances?: PbxInstanceSettings[];
        pbxHost?: string;
        pbxPort?: string;
        transport?: SIPTransport;
        registerInterval?: string;
        name?: string;
      };

      if (version === 0 && !Array.isArray(state.pbxInstances)) {
        const hasLegacyValues = Boolean(
          state.pbxHost || state.transport || state.pbxPort || state.name
        );

        const local = hasLegacyValues
          ? [
            normalizePbxInstance(
              {
                name: state.name ?? 'SIP 1',
                host: state.pbxHost ?? '',
                port: state.pbxPort,
                transport: state.transport ?? 'UDP',
                registerInterval: state.registerInterval ?? '300',
              },
              0
            ),
          ]
          : [];
        return {
          locale: state.locale === 'ko' ? 'ko' : 'en',
          pbxDefaultSeeded: true,
          localPbxProfiles: local,
          localPbxPrivate: local.length > 0,
          pbxInstances: local,
        } satisfies Partial<AppSettingsStoreState>;
      }

      return {
        locale: state.locale === 'ko' ? 'ko' : 'en',
        pbxInstances: state.pbxInstances,
      } satisfies Partial<AppSettingsStoreState>;
    },
    merge: (stored, current) => {
      if (!stored || typeof stored !== 'object') return current;
      const record = stored as { localPbxProfiles?: unknown; pbxInstances?: unknown; localPbxPrivate?: unknown };
      const legacy = !('localPbxProfiles' in record) && Array.isArray(record.pbxInstances);
      const rawLocal = Array.isArray(record.localPbxProfiles)
        ? record.localPbxProfiles
        : legacy && Array.isArray(record.pbxInstances) ? record.pbxInstances : [];
      const local = rawLocal.map(normalizePbxInstance);
      const seeded = 'pbxDefaultSeeded' in stored && typeof stored.pbxDefaultSeeded === 'boolean'
        ? stored.pbxDefaultSeeded
        : local.length > 0;
      const localPrivate = legacy || record.localPbxPrivate === true;
      return {
        ...current,
        locale: 'locale' in stored && stored.locale === 'ko' ? 'ko' : 'en',
        localPbxProfiles: local,
        localPbxPrivate: localPrivate,
        pbxInstances: local,
        pbxDefaultSeeded: seeded,
      };
    },
    partialize: (state) => ({
      locale: state.locale,
      localPbxProfiles: state.localPbxProfiles,
      localPbxPrivate: state.localPbxPrivate,
      pbxDefaultSeeded: state.pbxDefaultSeeded,
    }),
  }
);

export const useAppLocale = () =>
  useAppSettingsStore((state) => state.locale);

export const usePbxInstances = () =>
  useAppSettingsStore((state) => state.pbxInstances);

export const useAppSettingsActions = () =>
  useAppSettingsStore((state) => state.actions);
