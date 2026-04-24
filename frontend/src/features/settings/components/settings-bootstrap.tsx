import { useEffect } from 'react';
import { useAppSettingsActions } from '../store/app-settings-store';

export function SettingsBootstrap() {
  const { loadPbxInstances } = useAppSettingsActions();

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const load = () => {
      void loadPbxInstances().catch((error) => {
        console.error('Failed to load PBX settings:', error);
        if (!cancelled) {
          retryTimer = setTimeout(load, 2000);
        }
      });
    };

    load();

    return () => {
      cancelled = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
    };
  }, [loadPbxInstances]);

  return null;
}
