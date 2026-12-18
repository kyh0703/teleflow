import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { getPbxPort, getPbxProfileLabel, getPbxWebSocketPath } from '../pbx-profile';
import { describePbxCheck, probePbxConnection, type PbxCheck } from '../pbx-probe';
import { useAppSettingsStore, usePbxInstances, type PbxInstanceSettings } from '../store/app-settings-store';

export const PBX_MONITOR_INTERVAL_MS = 60_000;

function probeKey(profile: PbxInstanceSettings) {
  return JSON.stringify([
    profile.id, profile.host, profile.port, profile.transport, profile.wsPath,
    profile.natBindIp, profile.tlsServerName, profile.tlsCaFile, profile.tlsCertFile, profile.tlsKeyFile, profile.srtp,
  ]);
}

function failed(check: PbxCheck) {
  if ('code' in check && check.status === 'responded') return check.code >= 400 || check.code >= 300;
  return true;
}

export function usePbxMonitoring() {
  const profiles = usePbxInstances();
  const { messages, locale } = useI18n();
  const copy = messages.pbxConnection;
  const copyRef = useRef(copy);
  copyRef.current = copy;
  const statusRef = useRef(new Map<string, boolean>());
  const runningRef = useRef(new Set<string>());
  const enabledKey = profiles
    .filter((profile) => profile.monitorEnabled && profile.host.trim())
    .map(probeKey)
    .join('|');

  useEffect(() => {
    const enabled = useAppSettingsStore.getState().pbxInstances.filter(
      (profile) => profile.monitorEnabled && profile.host.trim(),
    );
    const activeKeys = new Set(enabled.map(probeKey));
    for (const key of [...statusRef.current.keys()]) {
      if (!activeKeys.has(key)) statusRef.current.delete(key);
    }
    let cancelled = false;

    async function run() {
      for (const profile of enabled) {
        if (cancelled) return;
        const key = probeKey(profile);
        if (runningRef.current.has(key)) continue;
        runningRef.current.add(key);
        let check: PbxCheck;
        try {
          check = await probePbxConnection(profile);
        } finally {
          runningRef.current.delete(key);
        }
        if (cancelled) return;
        const bad = failed(check);
        const previous = statusRef.current.get(key);
        statusRef.current.set(key, bad);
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
}

export function describeMonitoredProfile(profile: PbxInstanceSettings) {
  const transport = profile.transport;
  const port = getPbxPort(profile.port, transport);
  const path = getPbxWebSocketPath(profile.wsPath, transport) ?? '';
  return `${profile.host}:${port}${path}`;
}
