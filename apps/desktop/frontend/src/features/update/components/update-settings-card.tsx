import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Events } from '@wailsio/runtime';
import queryClient from '@/lib/query-client';
import { Download, RefreshCw, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/lib/i18n/provider';
import {
  CheckForUpdates,
  DownloadUpdate,
  GetUpdateStatus,
  RestartToUpdate,
  SetAutoUpdate,
} from '../../../../bindings/teleflow/internal/adapters/wails/binding/updatebinding';
import type { UpdateStateDTO as UpdateState } from '../../../../bindings/teleflow/internal/adapters/wails/binding/models';

function statusText(state: UpdateState | null, copy: ReturnType<typeof useI18n>['messages']['settingsGeneral']['updates']) {
  if (!state) {
    return copy.statusIdle;
  }
  switch (state.status) {
    case 'checking':
      return copy.statusChecking;
    case 'up-to-date':
    case 'current':
      return copy.statusCurrent;
    case 'available':
      return copy.statusAvailable.replace('{version}', state.remoteVersion || '-');
    case 'downloading':
    case 'verifying':
    case 'installing':
      return copy.statusDownloading;
    case 'ready':
      return copy.statusReady;
    case 'error':
      return state.error || copy.statusError;
    default:
      return copy.statusIdle;
  }
}

export function UpdateSettingsCard() {
  const { messages } = useI18n();
  const copy = messages.settingsGeneral.updates;
  const statusKey = ['update', 'status'] as const;
  const statusQuery = useQuery({
    queryKey: statusKey,
    queryFn: () => GetUpdateStatus(),
    staleTime: 30_000,
  }, queryClient);
  const state = statusQuery.data ?? null;
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<{ written: number; total: number } | null>(null);
  useEffect(() => {
    const off = [
      Events.On('wails:updater:download-progress', ({ data }) => {
        const update = data as { written?: number; total?: number } | null;
        if (update?.total && update.total > 0) setProgress({ written: update.written ?? 0, total: update.total });
      }),
      Events.On('wails:updater:download-started', () => setProgress({ written: 0, total: 0 })),
      Events.On('wails:updater:update-ready', () => {
        setProgress(null);
        void statusQuery.refetch();
      }),
      Events.On('wails:updater:error', ({ data }) => {
        setProgress(null);
        const info = data as { message?: string } | null;
        if (info?.message) toast.error(info.message);
        void statusQuery.refetch();
      }),
      Events.On('wails:updater:update-available', () => { void statusQuery.refetch(); }),
      Events.On('wails:updater:no-update', () => { void statusQuery.refetch(); }),
    ];
    return () => { off.forEach(stop => stop()); };
  }, [statusQuery]);
  const check = useMutation({
    mutationFn: () => CheckForUpdates(),
    onSuccess: nextState => { if (nextState) queryClient.setQueryData(statusKey, nextState); },
    onError: error => toast.error(String(error)),
  }, queryClient);
  const autoUpdate = useMutation({
    mutationFn: (enabled: boolean) => SetAutoUpdate(enabled),
    onSuccess: nextState => { if (nextState) queryClient.setQueryData(statusKey, nextState); },
    onError: error => toast.error(String(error)),
  }, queryClient);
  const download = useMutation({
    mutationFn: () => DownloadUpdate(),
    onSuccess: nextState => { if (nextState) queryClient.setQueryData(statusKey, nextState); },
    onError: error => toast.error(String(error)),
  }, queryClient);
  const restart = useMutation({
    mutationFn: () => RestartToUpdate(),
    onError: error => toast.error(String(error)),
  }, queryClient);

  const handleCheck = () => {
    setOpen(true);
    check.mutate();
  };
  const handleAutoUpdate = (enabled: boolean) => autoUpdate.mutate(enabled);
  const handleDownload = () => {
    setProgress({ written: 0, total: 0 });
    download.mutate(undefined, { onSettled: () => setProgress(null) });
  };
  const handleRestart = () => restart.mutate();

  const checking = check.isPending || state?.status === 'checking';
  const available = state?.status === 'available';
  const ready = state?.status === 'ready';
  const downloading = download.isPending || ['downloading', 'verifying', 'installing'].includes(state?.status ?? '');
  const busy = checking || downloading || restart.isPending;
  const percent = progress?.total ? Math.min(100, Math.round((progress.written / progress.total) * 100)) : null;

  return (
    <>
      <section aria-label={copy.title} className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="grid gap-4 px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h3 className="text-base font-semibold text-foreground">{copy.title}</h3>
              <p className="text-xs leading-5 text-muted-foreground">{copy.description}</p>
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{copy.appVersion}</span>{' '}
                <span className="font-mono">{state?.appVersion || '-'}</span>
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={handleCheck} disabled={checking}>
              <RefreshCw aria-hidden className={checking ? 'animate-spin' : undefined} />
              {checking ? copy.checking : copy.check}
            </Button>
          </div>
          <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
            <span className="min-w-0 space-y-0.5">
              <span className="block text-xs font-medium text-foreground">{copy.autoUpdate}</span>
              <span className="block text-xs leading-5 text-muted-foreground">{copy.autoUpdateHint}</span>
            </span>
            <Switch
              aria-label={copy.autoUpdate}
              checked={state?.autoUpdate ?? false}
              onCheckedChange={handleAutoUpdate}
            />
          </label>
        </div>
      </section>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>
              {state?.appVersion ? `${copy.appVersion} ${state.appVersion}` : copy.description}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <p role={state?.status === 'error' ? 'alert' : 'status'} className={state?.status === 'error' ? 'text-destructive' : 'text-foreground'}>
              {statusText(state, copy)}
            </p>
            {progress && (
              <div className="space-y-1">
                <Progress value={percent ?? 0} aria-label={copy.statusDownloading} />
                {percent != null && <p className="text-right text-xs tabular-nums text-muted-foreground">{percent}%</p>}
              </div>
            )}
            {state?.releaseNotes && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{copy.releaseNotes}</p>
                <p className="max-h-40 overflow-auto rounded-md border border-border bg-muted/40 p-2 text-xs leading-5 whitespace-pre-wrap">
                  {state.releaseNotes}
                </p>
              </div>
            )}
          </div>
          <DialogFooter className="gap-2">
            {available && !ready && (
              <Button type="button" onClick={handleDownload} disabled={busy}>
                <Download aria-hidden />
                {copy.download}
              </Button>
            )}
            {ready && (
              <Button type="button" onClick={handleRestart} disabled={busy}>
                <RotateCcw aria-hidden />
                {copy.restart}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {copy.close}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
