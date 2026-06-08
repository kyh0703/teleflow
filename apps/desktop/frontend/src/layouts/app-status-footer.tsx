import { useEffect, useState } from 'react';
import { GetAppVersion } from '../../bindings/teleflow/internal/adapters/wails/binding/updatebinding';

const COPYRIGHT_LABEL = '© TeleFlow';

export function AppStatusFooter() {
  const [appVersion, setAppVersion] = useState('');

  useEffect(() => {
    let cancelled = false;
    void GetAppVersion()
      .then((version) => {
        if (!cancelled) {
          setAppVersion(version);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAppVersion('');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const versionLabel = appVersion ? `v${appVersion}` : 'v-';

  return (
    <footer
      aria-label="Application status"
      title={`${versionLabel} · Copyright TeleFlow`}
      className="flex h-5 shrink-0 items-center justify-between gap-3 border-t border-border bg-background/95 px-3 text-[10px] font-light leading-none text-muted-foreground/75"
    >
      <span className="min-w-0 truncate">{COPYRIGHT_LABEL}</span>
      <span className="shrink-0 tabular-nums">{versionLabel}</span>
    </footer>
  );
}
