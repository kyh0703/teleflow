import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { create } from 'zustand';
import { useI18n } from '@/lib/i18n/provider';
import { getPbxPort, getPbxProfileLabel, getPbxWebSocketPath } from '../pbx-profile';
import { describePbxCheck, probePbxConnection, type PbxCheck } from '../pbx-probe';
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

export function useMonitorResult(profile: PbxInstanceSettings) {
  return useResults(state => state[probeKey(profile)]);
}

function failed(check: PbxCheck) {
  return check.status !== 'responded' || !('code' in check) || check.code < 200 || check.code >= 300;
}

export function usePbxMonitoring() {
  const profiles = usePbxInstances();
  const { registrations } = useDeviceRegistrations(profiles.length > 0);
  const { messages, locale } = useI18n();
  const copy = messages.pbxConnection;
  const copyRef = useRef(copy);
  copyRef.current = copy;
  const runningRef = useRef(new Map<string, Promise<PbxCheck>>());
  const deviceSnapshot = registrations.data;
  const enabledKey = profiles
    .filter((profile) => profile.host.trim() && isDeviceActive(deviceSnapshot?.[profile.id]))
    .map(probeKey)
    .join('|');

  useEffect(() => {
    const current = useAppSettingsStore.getState().pbxInstances;
    const enabled = current.filter((profile) => profile.host.trim() && isDeviceActive(deviceSnapshot?.[profile.id]));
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
        const bad = failed(check);
        const last = useResults.getState()[key];
        const previous = last && failed(last);
        useResults.setState({ [key]: check });
        if (previous === undefined) {
          if (bad) {
            const { label, hint } = describePbxCheck(copyRef.current, check);
            toast.error(`${getPbxProfileLabel(profile)} · ${label}`, hint ? { description: hint } : undefined);
          }
          continue;
        }
        if (bad !== previous) {
          const { label, hint } = describePbxCheck(copyRef.current, check);
          const message = bad
            ? `${getPbxProfileLabel(profile)} · ${label}`
            : `${copyRef.current.recovered}: ${getPbxProfileLabel(profile)}`;
          if (bad) toast.error(message, hint ? { description: hint } : undefined);
          else toast.success(message);
        }
      }
    }

    void run();
    const timer = window.setInterval(() => void run(), PBX_MONITOR_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabledKey, locale]);

  useEffect(() => () => useResults.setState({}, true), []);
}

export function describeMonitoredProfile(profile: PbxInstanceSettings) {
  const transport = profile.transport;
  const port = getPbxPort(profile.port, transport);
  const path = getPbxWebSocketPath(profile.wsPath, transport) ?? '';
  return `${profile.host}:${port}${path}`;
}
