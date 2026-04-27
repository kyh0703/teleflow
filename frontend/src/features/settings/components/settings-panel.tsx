import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { showPbxSettingsModal } from '@/components/modal/pbx-settings-modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
  type SIPTransport,
} from '../store/app-settings-store';

function isValidIPv4(value: string): boolean {
  const trimmedValue = value.trim();
  if (trimmedValue === '') {
    return true;
  }

  const octets = trimmedValue.split('.');
  if (octets.length !== 4) {
    return false;
  }

  return octets.every((octet) => {
    if (!/^\d+$/.test(octet)) {
      return false;
    }

    const number = Number(octet);
    return number >= 0 && number <= 255;
  });
}

export function SettingsPanel() {
  const pbxInstances = usePbxInstances();
  const { addPbxInstance, updatePbxInstance, removePbxInstance } = useAppSettingsActions();
  const { messages } = useI18n();
  const copy = messages.settingsSip;

  const handleAddInstance = async () => {
    const instance = await showPbxSettingsModal({
      copy: {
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
      },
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

  const handleRemoveInstance = async (instance: PbxInstanceSettings) => {
    const confirmed = await showConfirmModal(
      copy.removeConfirm.replace('{name}', instance.name || copy.unnamedInstance)
    );

    if (!confirmed) {
      return;
    }

    removePbxInstance(instance.id);
    toast.success(copy.removeSuccess);
  };

  const handleTransportChange = (instanceId: string, value: string) => {
    updatePbxInstance(instanceId, { transport: value as SIPTransport });
  };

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
            <TableRow className="hover:bg-transparent">
              <TableHead>Name</TableHead>
              <TableHead>Address</TableHead>
              <TableHead>Port</TableHead>
              <TableHead>Transport</TableHead>
              <TableHead>Expires</TableHead>
              <TableHead className="w-[56px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {pbxInstances.length > 0 ? (
              pbxInstances.map((instance) => {
                const isAddressValid = isValidIPv4(instance.host);

                return (
                  <TableRow key={instance.id}>
                    <TableCell>
                      <Input
                        value={instance.name}
                        onChange={(event) =>
                          updatePbxInstance(instance.id, { name: event.target.value })
                        }
                        placeholder="SIP 1"
                      />
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <Input
                          value={instance.host}
                          onChange={(event) =>
                            updatePbxInstance(instance.id, { host: event.target.value })
                          }
                          placeholder={copy.addressPlaceholder}
                          aria-invalid={!isAddressValid}
                        />
                        {!isAddressValid ? (
                          <p className="text-xs text-destructive">
                            {copy.addressValidationMessage}
                          </p>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Input
                        value={instance.port}
                        onChange={(event) =>
                          updatePbxInstance(instance.id, {
                            port: event.target.value.replace(/[^\d]/g, ''),
                          })
                        }
                        placeholder="5060"
                        inputMode="numeric"
                      />
                    </TableCell>
                    <TableCell>
                      <Select
                        value={instance.transport}
                        onValueChange={(value) => handleTransportChange(instance.id, value)}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="UDP">UDP</SelectItem>
                          <SelectItem value="TCP">TCP</SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      <Input
                        value={instance.registerInterval}
                        onChange={(event) =>
                          updatePbxInstance(instance.id, {
                            registerInterval: event.target.value.replace(/[^\d]/g, ''),
                          })
                        }
                        placeholder="300"
                        inputMode="numeric"
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => handleRemoveInstance(instance)}
                        aria-label={copy.deleteLabel}
                        title={copy.deleteTitle}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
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
