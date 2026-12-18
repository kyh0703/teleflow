import { useCallback, useEffect, useState } from 'react';
import { Dialogs } from '@wailsio/runtime';
import { FolderOpen } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { Database, Trash2 } from 'lucide-react';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { logApi, type Storage } from '@/features/logs/api';
import { refreshRunLogs } from '@/features/logs/store/run-log-store';
import { useI18n } from '@/lib/i18n/provider';

function formatBytes(bytes: number) {
  const unit = bytes >= 1024 ** 3 ? 'GB' : bytes >= 1024 ** 2 ? 'MB' : bytes >= 1024 ? 'KB' : 'B';
  const divisor = unit === 'GB' ? 1024 ** 3 : unit === 'MB' ? 1024 ** 2 : unit === 'KB' ? 1024 : 1;
  return `${(bytes / divisor).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${unit}`;
}

export function RunLogSettings() {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const storageKey = ['runLogs', 'storage'] as const;
  const storageQuery = useQuery({
    queryKey: storageKey,
    queryFn: () => logApi.getStorage(),
    staleTime: 30_000,
  }, queryClient);
  const [days, setDays] = useState('');
  const [recordingDays, setRecordingDays] = useState('0');
  const [sizeGB, setSizeGB] = useState('');
  const [storeRaw, setStoreRaw] = useState(true);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [logDirectory, setLogDirectory] = useState('');
  const [directoryBusy, setDirectoryBusy] = useState(false);
  const [directoryError, setDirectoryError] = useState('');
  const storage = storageQuery.data ?? null;

  const applyFields = useCallback((next: Storage) => {
    setDays(String(next.retention.days));
    setRecordingDays(String(next.retention.recordingDays ?? 0));
    setSizeGB(String(next.retention.maxBytes / 1024 ** 3));
    setStoreRaw(next.retention.storeRaw);
  }, []);
  const applyStorage = useCallback((next: Storage) => {
    queryClient.setQueryData(storageKey, next);
    applyFields(next);
  }, [applyFields]);

  useEffect(() => {
    if (storageQuery.data) applyFields(storageQuery.data);
  }, [storageQuery.data, applyFields]);

  useEffect(() => {
    let active = true;
    logApi.getLogDirectory().then((directory) => { if (active) setLogDirectory(directory); }, () => {});
    return () => { active = false; };
  }, []);

  async function changeDirectory(directory: string) {
    setDirectoryBusy(true);
    setDirectoryError('');
    try {
      const next = await logApi.setLogDirectory(directory);
      setLogDirectory(next);
      applyStorage(await logApi.getStorage());
      refreshRunLogs();
    } catch {
      setDirectoryError(copy.logDirectoryFailed);
    } finally {
      setDirectoryBusy(false);
    }
  }

  async function chooseDirectory() {
    try {
      const path = await Dialogs.OpenFile({
        Title: copy.logDirectory,
        CanChooseFiles: false,
        CanChooseDirectories: true,
        AllowsMultipleSelection: false,
      });
      if (typeof path === 'string' && path) await changeDirectory(path);
    } catch {
      setDirectoryError(copy.logDirectoryFailed);
    }
  }

  async function save() {
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      applyStorage(await logApi.setRetention({
        days: Number(days), recordingDays: Number(recordingDays), maxBytes: Math.round(Number(sizeGB) * 1024 ** 3), storeRaw,
      }));
      refreshRunLogs();
      setSaved(true);
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }

  async function clear() {
    if (!await showConfirmModal(copy.clearConfirm)) return;
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      await logApi.clearAll();
      refreshRunLogs();
      applyStorage(await logApi.getStorage());
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }

  const errorText = error || (storageQuery.isError ? String(storageQuery.error) : '');
  const unavailable = errorText.includes('run log storage unavailable');
  return <section aria-label={copy.title} aria-busy={busy} className="operator-panel @container min-w-0 space-y-4 p-4">
    <header className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <h2 className="operator-section-title mr-auto flex items-center gap-2">
        <Database className="size-4 text-muted-foreground" aria-hidden="true" />{copy.title}
      </h2>
      {storage && !unavailable && <div role="group" aria-label={copy.usage} className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
        <span className="font-medium text-foreground">{formatBytes(storage.bytes)}</span>
        <span>{copy.runCount.replace('{count}', storage.runs.toLocaleString())}</span>
        <span>{copy.pinnedCount.replace('{count}', storage.pinned.toLocaleString())}</span>
      </div>}
    </header>
    {errorText && <p role="alert" className="wrap-anywhere text-sm text-destructive">{unavailable ? copy.storageUnavailable : errorText}</p>}
    {!unavailable && (storage ? (
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); void save(); }}>
        <div className="grid gap-3 text-[13px] font-medium @min-[25rem]:grid-cols-3">
          <label className="grid content-end gap-1.5">{copy.retentionDays}
            <Input type="number" required min={1} max={3650} step={1} value={days} disabled={busy}
              onChange={event => { setDays(event.target.value); setSaved(false); }} />
          </label>
          <label className="grid content-end gap-1.5">{copy.maxSizeGB}
            <Input type="number" required min={0.0625} max={1024} step="any" value={sizeGB} disabled={busy}
              onChange={event => { setSizeGB(event.target.value); setSaved(false); }} />
          </label>
          <label className="grid content-end gap-1.5">{copy.recordingDays}
            <Input type="number" required min={0} max={3650} step={1} value={recordingDays} disabled={busy}
              aria-describedby="recording-retention-hint" onChange={event => { setRecordingDays(event.target.value); setSaved(false); }} />
          </label>
          <p id="recording-retention-hint" className="col-span-full text-xs leading-5 font-normal text-muted-foreground">
            {copy.recordingRetentionHint}
          </p>
        </div>
        <div className="grid gap-2 border-t pt-3">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-[13px] font-medium">{copy.logDirectory}</span>
            <span className="select-text font-mono text-xs wrap-anywhere text-muted-foreground">{logDirectory || '…'}</span>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">{copy.logDirectoryHint}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy || directoryBusy} onClick={() => void chooseDirectory()}>
              <FolderOpen aria-hidden="true" />{directoryBusy ? copy.logDirectorySaving : copy.logDirectoryChoose}
            </Button>
          </div>
          {directoryError && <p role="alert" className="text-xs text-destructive">{directoryError}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t pt-3">
          <label className="flex cursor-pointer items-center gap-2 text-[13px]">
            <Checkbox checked={storeRaw} disabled={busy}
              onCheckedChange={checked => { setStoreRaw(checked); setSaved(false); }} />
            {copy.storeRaw}
          </label>
          <Button type="submit" size="sm" variant="outline" disabled={busy}>{copy.saveRetention}</Button>
          {saved && <p role="status" className="text-xs text-[var(--flow-success-text)]">{copy.retentionSaved}</p>}
          <Button type="button" className="ml-auto text-destructive hover:bg-destructive/10 hover:text-destructive" size="sm"
            variant="ghost" disabled={busy} onClick={() => void clear()}>
            <Trash2 aria-hidden="true" />{copy.clearAll}
          </Button>
        </div>
      </form>
    ) : !error && <p role="status" className="text-sm text-muted-foreground">{copy.loading}</p>)}
  </section>;
}
