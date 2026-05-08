import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import { Plus, Trash2 } from 'lucide-react';
import { useCallback, useMemo } from 'react';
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
      title: copy.addModal.title,
      nameLabel: copy.addModal.nameLabel,
      addressLabel: copy.addModal.addressLabel,
      portLabel: copy.addModal.portLabel,
      transportLabel: copy.addModal.transportLabel,
      registerIntervalLabel: copy.addModal.registerIntervalLabel,
      addressPlaceholder: copy.addressPlaceholder,
      addressValidationMessage: copy.addressValidationMessage,
      cancelLabel: copy.addModal.cancelLabel,
      confirmLabel: copy.addModal.confirmLabel,
    }),
    [
      copy.addModal.addressLabel,
      copy.addModal.cancelLabel,
      copy.addModal.confirmLabel,
      copy.addModal.nameLabel,
      copy.addModal.portLabel,
      copy.addModal.registerIntervalLabel,
      copy.addModal.title,
      copy.addModal.transportLabel,
      copy.addressPlaceholder,
      copy.addressValidationMessage,
    ]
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
        port: '5060',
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

  const handleEditInstance = useCallback(async (instance: PbxInstanceSettings) => {
    const nextValue = await showPbxSettingsModal({
      copy: editModalCopy,
      defaultValue: {
        name: instance.name,
        host: instance.host,
        port: instance.port,
        transport: instance.transport,
        registerInterval: instance.registerInterval,
      },
    });

    if (!nextValue) {
      return;
    }

    updatePbxInstance(instance.id, nextValue);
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
        cell: ({ getValue }) => (
          <span className="tabular-nums text-muted-foreground">{getValue<string>() || '-'}</span>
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
    </div>
  );
}
