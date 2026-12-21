import { useMutationState, useQuery } from '@tanstack/react-query';
import { createPersistStore } from '@/lib/store';
import queryClient, { runTransientMutation } from '@/lib/query-client';
import type { DeviceRequest, DeviceStatus } from '../../../../bindings/teleflow/internal/adapters/sip/diago/models';
import {
  DeviceRegistrations,
  StartDeviceRegistration,
  StopDeviceRegistration,
} from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';

const deviceKey = ['pbx-device-registrations'] as const;
const useRegistrationPreferences = createPersistStore<{ required: Record<string, boolean> }>(
  () => ({ required: {} }),
  { name: 'teleflow-pbx-register-required', partialize: state => ({ required: state.required }) },
);

export function getPbxRegistrationPreference(profileId: string) {
  return useRegistrationPreferences.getState().required[profileId];
}

export function isPbxRegistrationRequired(profileId: string, status?: DeviceStatus) {
  return getPbxRegistrationPreference(profileId) ?? Boolean(status && status.phase !== 'stopped');
}

export function setPbxRegistrationRequired(profileId: string, required: boolean | undefined) {
  useRegistrationPreferences.setState(state => {
    if (required === undefined) delete state.required[profileId];
    else state.required[profileId] = required;
  });
}

export function isDeviceActive(device?: DeviceStatus) {
  return device?.phase === 'registering' || device?.phase === 'registered' || device?.phase === 'stopping';
}

export function useDeviceRegistrations(enabled: boolean) {
  const registrations = useQuery({
    queryKey: deviceKey,
    queryFn: () => DeviceRegistrations(),
    enabled,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: ({ state }) => state.data && Object.values(state.data).some(isDeviceActive) ? 1_000 : 5_000,
  }, queryClient);
  const pendingIds = useMutationState({
    filters: { mutationKey: deviceKey, status: 'pending' },
    select: mutation => mutation.options.mutationKey?.[1],
  }, queryClient);
  return { registrations, pendingIds };
}

export function setDeviceRegistration(id: string, request?: DeviceRequest) {
  if (request) setPbxRegistrationRequired(id, true);
  return runTransientMutation([...deviceKey, id], async () => {
    try {
      if (request) await StartDeviceRegistration(id, request);
      else {
        await StopDeviceRegistration(id);
        setPbxRegistrationRequired(id, false);
      }
    } finally {
      await queryClient.invalidateQueries({ queryKey: deviceKey });
    }
  });
}
