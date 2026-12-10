import { createPersistStore } from '@/lib/store';
import type { AppLocale } from '@/lib/i18n/types';
import { getPbxNatSettings, getPbxPort, getPbxSecuritySettings, SIP_TRANSPORTS, type PbxNatSettings, type PbxSecuritySettings } from '../pbx-profile';

export type SIPTransport = (typeof SIP_TRANSPORTS)[number];

export interface PbxInstanceSettings extends PbxSecuritySettings, PbxNatSettings {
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
  actions: {
    setLocale: (locale: AppLocale) => void;
    addPbxInstance: (
      initialValues?: Partial<Omit<PbxInstanceSettings, 'id'>>
    ) => PbxInstanceSettings;
    updatePbxInstance: (id: string, patch: Partial<Omit<PbxInstanceSettings, 'id'>>) => void;
    removePbxInstance: (id: string) => void;
  };
}

function createId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `pbx-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizePbxInstance(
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
    registerInterval: instance?.registerInterval || '300',
    ...getPbxSecuritySettings(transport, instance ?? {}),
    ...getPbxNatSettings(instance ?? {}),
  };
}

export const useAppSettingsStore = createPersistStore<AppSettingsStoreState>(
  (set, get) => ({
    locale: 'en',
    pbxInstances: [],
    actions: {
      setLocale: (locale) => {
        set((state) => {
          state.locale = locale;
        });
      },
      addPbxInstance: (initialValues) => {
        const index = get().pbxInstances.length;
        const instance = normalizePbxInstance(initialValues, index);

        set((state) => {
          state.pbxInstances.push(instance);
        });

        return instance;
      },
      updatePbxInstance: (id, patch) => {
        set((state) => {
          const target = state.pbxInstances.find(
            (instance: PbxInstanceSettings) => instance.id === id
          );

          if (!target) {
            return;
          }

          Object.assign(target, patch);
          target.port = getPbxPort(target.port, target.transport);
          Object.assign(target, getPbxSecuritySettings(target.transport, target));
          Object.assign(target, getPbxNatSettings(target));
        });
      },
      removePbxInstance: (id) => {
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

        return {
          locale: state.locale === 'ko' ? 'ko' : 'en',
          pbxInstances: hasLegacyValues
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
            : [],
        } satisfies Partial<AppSettingsStoreState>;
      }

      return {
        locale: state.locale === 'ko' ? 'ko' : 'en',
        pbxInstances: Array.isArray(state.pbxInstances)
          ? state.pbxInstances.map((instance, index) => normalizePbxInstance(instance, index))
          : [],
      } satisfies Partial<AppSettingsStoreState>;
    },
    partialize: (state) => ({
      locale: state.locale,
      pbxInstances: state.pbxInstances,
    }),
  }
);

export const useAppLocale = () =>
  useAppSettingsStore((state) => state.locale);

export const usePbxInstances = () =>
  useAppSettingsStore((state) => state.pbxInstances);

export const useAppSettingsActions = () =>
  useAppSettingsStore((state) => state.actions);
