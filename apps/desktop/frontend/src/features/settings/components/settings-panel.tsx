import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import { Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useI18n } from '@/lib/i18n/provider';
import { logApi, type Storage } from '@/features/logs/api';
import { refreshRunLogs } from '@/features/logs/store/run-log-store';
import { getPbxPort } from '../pbx-profile';
import {
  useAppSettingsActions,
  usePbxInstances,
  type PbxInstanceSettings,
} from '../store/app-settings-store';
import { showPbxSettingsModal } from './pbx-settings-modal';

export function SettingsPanel() {
  const pbxInstances = usePbxInstances();
  const { addPbxInstance, updatePbxInstance, removePbxInstance } = useAppSettingsActions();
  const { messages } = useI18n();
  const copy = messages.settingsSip;

  const addModalCopy = useMemo(
    () => ({
      ...copy.addModal,
      addressPlaceholder: copy.addressPlaceholder,
      addressValidationMessage: copy.addressValidationMessage,
      security: copy.security,
      nat: copy.nat,
    }),
    [copy]
  );

  const editModalCopy = useMemo(
    () => ({
      ...addModalCopy,
      title: copy.editModal.title,
    }),
    [addModalCopy, copy.editModal.title]
  );

  const handleAddInstance = async () => {
    const instance = await showPbxSettingsModal({
      copy: addModalCopy,
      defaultValue: {
        name: `SIP ${pbxInstances.length + 1}`,
        host: '',
        port: '',
        transport: 'UDP',
        registerInterval: '300',
      },
    });

    if (!instance) {
      return;
    }

    addPbxInstance(instance);
    toast.success(copy.addSuccess);
  };

  const handleRemoveInstance = useCallback(async (instance: PbxInstanceSettings) => {
    const confirmed = await showConfirmModal(
      copy.removeConfirm.replace('{name}', instance.name || copy.unnamedInstance)
    );

    if (!confirmed) {
      return;
    }

    removePbxInstance(instance.id);
    toast.success(copy.removeSuccess);
  }, [copy.removeConfirm, copy.removeSuccess, copy.unnamedInstance, removePbxInstance]);

  const handleEditInstance = useCallback(async ({ id, ...defaultValue }: PbxInstanceSettings) => {
    const nextValue = await showPbxSettingsModal({
      copy: editModalCopy,
      defaultValue,
    });

    if (!nextValue) {
      return;
    }

    updatePbxInstance(id, nextValue);
  }, [editModalCopy, updatePbxInstance]);

  const columns = useMemo<ColumnDef<PbxInstanceSettings>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Name',
        cell: ({ getValue }) => (
          <span className="font-medium text-foreground">
            {getValue<string>() || copy.unnamedInstance}
          </span>
        ),
      },
      {
        accessorKey: 'host',
        header: 'Address',
        cell: ({ getValue }) => (
          <span className="text-muted-foreground">{getValue<string>() || '-'}</span>
        ),
      },
      {
        accessorKey: 'port',
        header: 'Port',
        cell: ({ row }) => (
          <span className="tabular-nums text-muted-foreground">
            {getPbxPort(row.original.port, row.original.transport)}
          </span>
        ),
      },
      {
        accessorKey: 'transport',
        header: 'Transport',
        cell: ({ getValue }) => (
          <span className="text-muted-foreground">{getValue<string>() || '-'}</span>
        ),
      },
      {
        accessorKey: 'registerInterval',
        header: 'Expires',
        cell: ({ getValue }) => (
          <span className="tabular-nums text-muted-foreground">{getValue<string>() || '-'}</span>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={(event) => {
              event.stopPropagation();
              void handleRemoveInstance(row.original);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            aria-label={copy.deleteLabel}
            title={copy.deleteTitle}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        ),
        size: 56,
      },
    ],
    [copy.deleteLabel, copy.deleteTitle, copy.unnamedInstance, handleRemoveInstance]
  );

  const table = useReactTable({
    data: pbxInstances,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="space-y-6 p-5">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-base font-semibold text-foreground">{copy.sectionTitle}</h2>
        <Button type="button" variant="outline" onClick={handleAddInstance}>
          <Plus className="h-4 w-4" />
          {copy.addButton}
        </Button>
      </div>

      <div className="overflow-hidden rounded-lg border border-border bg-card dark:bg-[#242426]">
        <Table>
          <TableHeader className="bg-[#f5f5f7] dark:bg-[#1d1d1f]">
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="hover:bg-transparent">
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className={header.column.id === 'actions' ? 'w-[56px]' : undefined}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.length > 0 ? (
              table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  className="cursor-default"
                  onDoubleClick={() => {
                    void handleEditInstance(row.original);
                  }}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={6} className="h-28 text-center text-sm text-muted-foreground">
                  {copy.emptyState}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <RunLogSettings />
    </div>
  );
}

function formatBytes(bytes: number) {
  const unit = bytes >= 1024 ** 3 ? 'GB' : bytes >= 1024 ** 2 ? 'MB' : bytes >= 1024 ? 'KB' : 'B';
  const divisor = unit === 'GB' ? 1024 ** 3 : unit === 'MB' ? 1024 ** 2 : unit === 'KB' ? 1024 : 1;
  return `${(bytes / divisor).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${unit}`;
}

function RunLogSettings() {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const [storage, setStorage] = useState<Storage | null>(null);
  const [days, setDays] = useState('');
  const [sizeGB, setSizeGB] = useState('');
  const [storeRaw, setStoreRaw] = useState(true);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const applyStorage = useCallback((next: Storage) => {
    setStorage(next);
    setDays(String(next.retention.days));
    setSizeGB(String(next.retention.maxBytes / 1024 ** 3));
    setStoreRaw(next.retention.storeRaw);
  }, []);

  useEffect(() => {
    let active = true;
    void logApi.getStorage().then((next) => {
      if (active) applyStorage(next);
    }).catch((cause) => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [applyStorage]);

  async function save() {
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      applyStorage(await logApi.setRetention({ days: Number(days), maxBytes: Math.round(Number(sizeGB) * 1024 ** 3), storeRaw }));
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

  const unavailable = error.includes('run log storage unavailable');
  const control = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return <section aria-label={copy.title} className="space-y-3 border-t border-border pt-5">
    <h2 className="text-base font-semibold text-foreground">{copy.title}</h2>
    {error && <p role="alert" className="break-words text-sm text-destructive">{unavailable ? copy.storageUnavailable : error}</p>}
    {!unavailable && (storage ? <>
      <div aria-label={copy.usage} className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>{formatBytes(storage.bytes)}</span>
        <span>{copy.runCount.replace('{count}', storage.runs.toLocaleString())}</span>
        <span>{copy.pinnedCount.replace('{count}', storage.pinned.toLocaleString())}</span>
      </div>
      <form className="grid max-w-xl gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="grid gap-1 text-sm font-medium">{copy.retentionDays}<input type="number" required min={1} max={3650} step={1} className={control} value={days} disabled={busy} onChange={(event) => { setDays(event.target.value); setSaved(false); }} /></label>
        <label className="grid gap-1 text-sm font-medium">{copy.maxSizeGB}<input type="number" required min={0.0625} max={1024} step="any" className={control} value={sizeGB} disabled={busy} onChange={(event) => { setSizeGB(event.target.value); setSaved(false); }} /></label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={storeRaw} disabled={busy} onChange={(event) => { setStoreRaw(event.target.checked); setSaved(false); }} />{copy.storeRaw}</label>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <Button type="submit" size="sm" variant="outline" disabled={busy}>{copy.saveRetention}</Button>
          <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void clear()}><Trash2 className="size-4" />{copy.clearAll}</Button>
        </div>
        {saved && <p role="status" className="text-xs text-muted-foreground sm:col-span-2">{copy.retentionSaved}</p>}
      </form>
    </> : !error && <p role="status" className="text-sm text-muted-foreground">{copy.loading}</p>)}
  </section>;
}
