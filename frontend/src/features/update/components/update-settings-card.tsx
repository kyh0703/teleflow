import { useEffect, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/lib/i18n/provider';
import {
  CheckForUpdates,
  GetUpdateStatus,
  SaveManifestURL,
} from '../../../../bindings/teleflow/internal/binding/updatebinding';
import type { State as UpdateState } from '../../../../bindings/teleflow/internal/update/models';

function formatStatus(state: UpdateState | null, copy: ReturnType<typeof useI18n>['messages']['settingsGeneral']['updates']) {
  if (!state) {
    return copy.statusIdle;
  }
  if (state.status === 'available') {
    return copy.statusAvailable.replace('{version}', state.remoteVersion || '-');
  }
  if (state.status === 'current') {
    return copy.statusCurrent;
  }
  if (state.status === 'error') {
    return state.error || copy.statusError;
  }
  return copy.statusIdle;
}

export function UpdateSettingsCard() {
  const { messages } = useI18n();
  const copy = messages.settingsGeneral.updates;
  const [state, setState] = useState<UpdateState | null>(null);
  const [manifestURL, setManifestURL] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isChecking, setIsChecking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void GetUpdateStatus()
      .then((nextState) => {
        if (!cancelled && nextState) {
          setState(nextState);
          setManifestURL(nextState.manifestUrl);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error(String(error));
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const nextState = await SaveManifestURL(manifestURL);
      if (nextState) {
        setState(nextState);
        setManifestURL(nextState.manifestUrl);
      }
      toast.success(copy.saveSuccess);
    } catch (error) {
      toast.error(String(error));
    } finally {
      setIsSaving(false);
    }
  };

  const handleCheck = async () => {
    setIsChecking(true);
    try {
      if (manifestURL.trim() !== (state?.manifestUrl ?? '').trim()) {
        const savedState = await SaveManifestURL(manifestURL);
        if (savedState) {
          setState(savedState);
          setManifestURL(savedState.manifestUrl);
        }
      }

      const nextState = await CheckForUpdates();
      if (nextState) {
        setState(nextState);
        setManifestURL(nextState.manifestUrl);
      }
    } catch (error) {
      toast.error(String(error));
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm dark:border-white/5 dark:bg-[#20222b]">
      <div className="space-y-4 px-5 py-5">
        <div className="space-y-1.5 text-left">
          <h3 className="text-base font-semibold tracking-tight text-foreground">{copy.title}</h3>
          <p className="text-xs leading-5 text-muted-foreground">{copy.description}</p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={manifestURL}
            onChange={(event) => setManifestURL(event.target.value)}
            placeholder={copy.placeholder}
            aria-label={copy.inputLabel}
            className="border-border/70 bg-background/80 shadow-none dark:border-white/10 dark:bg-[#262935]"
          />
          <div className="flex shrink-0 gap-2">
            <Button type="button" variant="outline" onClick={handleSave} disabled={isSaving || isChecking}>
              <Save className="h-4 w-4" />
              {copy.save}
            </Button>
            <Button type="button" onClick={handleCheck} disabled={isSaving || isChecking}>
              <RefreshCw className="h-4 w-4" />
              {copy.check}
            </Button>
          </div>
        </div>

        <div className="grid gap-2 rounded-lg border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground dark:border-white/10 dark:bg-white/[0.03] sm:grid-cols-2">
          <div>
            <span className="font-medium text-foreground">{copy.appVersion}</span> {state?.appVersion || '-'}
          </div>
          <div>
            <span className="font-medium text-foreground">{copy.platform}</span> {state?.platformKey || '-'}
          </div>
          <div className="sm:col-span-2">
            <span className="font-medium text-foreground">{copy.status}</span> {formatStatus(state, copy)}
          </div>
        </div>
      </div>
    </div>
  );
}
