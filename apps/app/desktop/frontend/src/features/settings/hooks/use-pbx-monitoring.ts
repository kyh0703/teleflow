import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { getPbxPort, getPbxWebSocketPath } from '../pbx-profile';
import { probePbxConnection, type PbxCheck } from '../pbx-probe';
import { createPersistStore } from '@/lib/store';
import { useAppSettingsStore, usePbxInstances, type PbxInstanceSettings } from '../store/app-settings-store';
import { isDeviceActive, useDeviceRegistrations } from './use-device-registrations';

export const PBX_MONITOR_INTERVAL_MS = 60_000;

function probeKey(profile: PbxInstanceSettings) {
  return JSON.stringify([
    profile.id, profile.host, profile.port, profile.transport, profile.wsPath,
    profile.natBindIp, profile.tlsServerName, profile.tlsCaFile, profile.tlsCertFile, profile.tlsKeyFile,
  ]);
}

const useResults = create<Record<string, PbxCheck | undefined>>(() => ({}));
const useMonitorPreferences = createPersistStore<{ enabled: Record<string, boolean> }>(
  () => ({ enabled: {} }),
  { name: 'teleflow-pbx-monitoring', partialize: state => ({ enabled: state.enabled }) },
);

export function getPbxMonitorPreference(profileId: string) {
  return useMonitorPreferences.getState().enabled[profileId];
}

export function useMonitorResult(profile: PbxInstanceSettings) {
  return useResults(state => state[probeKey(profile)]);
}

export function usePbxMonitorEnabled(profile: PbxInstanceSettings, registrationActive: boolean) {
  const preference = useMonitorPreferences(state => state.enabled[profile.id]);
  return preference ?? registrationActive;
}

export function setPbxMonitorEnabled(profileId: string, enabled: boolean | undefined) {
  useMonitorPreferences.setState(state => {
    if (enabled === undefined) delete state.enabled[profileId];
    else state.enabled[profileId] = enabled;
  });
}


export function usePbxMonitoring() {
  const profiles = usePbxInstances();
  const { registrations } = useDeviceRegistrations(profiles.length > 0);
  const preferences = useMonitorPreferences(state => state.enabled);
  const runningRef = useRef(new Map<string, Promise<PbxCheck>>());
  const deviceSnapshot = registrations.data;
  const enabledKey = profiles
    .filter((profile) => profile.host.trim() && (preferences[profile.id] ?? isDeviceActive(deviceSnapshot?.[profile.id])))
    .map(probeKey)
    .join('|');

  useEffect(() => {
    const current = useAppSettingsStore.getState().pbxInstances;
    const enabled = current.filter((profile) => profile.host.trim() && (preferences[profile.id] ?? isDeviceActive(deviceSnapshot?.[profile.id])));
    const activeKeys = new Set(enabled.map(probeKey));
    const results = useResults.getState();
    if (Object.keys(results).some(key => !activeKeys.has(key))) {
      useResults.setState(Object.fromEntries(Object.entries(results).filter(([key]) => activeKeys.has(key))), true);
    }
    for (const key of runningRef.current.keys()) {
      if (!activeKeys.has(key)) runningRef.current.delete(key);
    }
    let cancelled = false;

    async function run() {
      for (const profile of enabled) {
        if (cancelled) return;
        const key = probeKey(profile);
        const request = runningRef.current.get(key) ?? probePbxConnection(profile);
        runningRef.current.set(key, request);
        const check = await request;
        if (cancelled || runningRef.current.get(key) !== request) return;
        runningRef.current.delete(key);
        useResults.setState({ [key]: check });
      }
    }

    void run();
    const timer = window.setInterval(() => void run(), PBX_MONITOR_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabledKey]);

  useEffect(() => () => useResults.setState({}, true), []);
}

export function describeMonitoredProfile(profile: PbxInstanceSettings) {
  const transport = profile.transport;
  const port = getPbxPort(profile.port, transport);
  const path = getPbxWebSocketPath(profile.wsPath, transport) ?? '';
  return `${profile.host}:${port}${path}`;
}
