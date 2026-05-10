import { overlay } from 'overlay-kit';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Modal, ModalAction } from '@/components/modal/modal';

export type PbxSettingsModalValue = {
  name: string;
  host: string;
  port: string;
  transport: 'UDP' | 'TCP';
  registerInterval: string;
};

type PbxSettingsModalCopy = {
  title: string;
  nameLabel: string;
  addressLabel: string;
  portLabel: string;
  transportLabel: string;
  registerIntervalLabel: string;
  addressPlaceholder: string;
  addressValidationMessage: string;
  cancelLabel: string;
  confirmLabel: string;
};

type PbxSettingsModalProps = {
  copy: PbxSettingsModalCopy;
  defaultValue: PbxSettingsModalValue;
  onClose?: (value: PbxSettingsModalValue | null) => void;
};

type ShowPbxSettingsModalOptions = {
  copy: PbxSettingsModalCopy;
  defaultValue: PbxSettingsModalValue;
};

function isValidIPv4(value: string): boolean {
  const trimmedValue = value.trim();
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

function normalizeNumericInput(value: string): string {
  return value.replace(/[^\d]/g, '');
}

function createPbxSettingsSchema(copy: PbxSettingsModalCopy) {
  return z.object({
    name: z.string(),
    host: z
      .string()
      .trim()
      .min(1, copy.addressValidationMessage)
      .refine(isValidIPv4, copy.addressValidationMessage),
    port: z.string(),
    transport: z.enum(['UDP', 'TCP']),
    registerInterval: z.string(),
  });
}

export function PbxSettingsModal({
  copy,
  defaultValue,
  onClose,
}: Readonly<PbxSettingsModalProps>) {
  const schema = createPbxSettingsSchema(copy);
  const {
    formState: { errors, isValid },
    handleSubmit,
    register,
    setFocus,
    setValue,
    watch,
  } = useForm<PbxSettingsModalValue>({
    defaultValues: defaultValue,
    mode: 'onChange',
    resolver: zodResolver(schema),
  });
  const selectedTransport = watch('transport');
  const portField = register('port');
  const registerIntervalField = register('registerInterval');

  useEffect(() => {
    setFocus('name', { shouldSelect: true });
  }, [setFocus]);

  const handleConfirm = (draft: PbxSettingsModalValue) => {
    onClose?.({
      name: draft.name.trim() || defaultValue.name,
      host: draft.host.trim(),
      port: draft.port.trim() || defaultValue.port,
      transport: draft.transport,
      registerInterval: draft.registerInterval.trim() || defaultValue.registerInterval,
    });
  };

  return (
    <form onSubmit={handleSubmit(handleConfirm)}>
      <div className="space-y-4">
        <h2 className="text-xl font-semibold">{copy.title}</h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="pbx-modal-name">{copy.nameLabel}</Label>
            <Input
              id="pbx-modal-name"
              {...register('name')}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pbx-modal-host">{copy.addressLabel}</Label>
            <Input
              id="pbx-modal-host"
              placeholder={copy.addressPlaceholder}
              aria-invalid={Boolean(errors.host)}
              {...register('host')}
            />
            {errors.host?.message ? (
              <p className="text-xs text-destructive">{errors.host.message}</p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="pbx-modal-port">{copy.portLabel}</Label>
            <Input
              id="pbx-modal-port"
              inputMode="numeric"
              placeholder="5060"
              name={portField.name}
              onBlur={portField.onBlur}
              onChange={(event) => {
                event.target.value = normalizeNumericInput(event.target.value);
                portField.onChange(event);
              }}
              ref={portField.ref}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pbx-modal-transport">{copy.transportLabel}</Label>
            <Select
              value={selectedTransport}
              onValueChange={(value) => {
                setValue('transport', value === 'TCP' ? 'TCP' : 'UDP', {
                  shouldDirty: true,
                  shouldValidate: true,
                });
              }}
            >
              <SelectTrigger id="pbx-modal-transport">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="UDP">UDP</SelectItem>
                <SelectItem value="TCP">TCP</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="pbx-modal-register-interval">{copy.registerIntervalLabel}</Label>
            <Input
              id="pbx-modal-register-interval"
              inputMode="numeric"
              placeholder="300"
              name={registerIntervalField.name}
              onBlur={registerIntervalField.onBlur}
              onChange={(event) => {
                event.target.value = normalizeNumericInput(event.target.value);
                registerIntervalField.onChange(event);
              }}
              ref={registerIntervalField.ref}
            />
          </div>
        </div>
      </div>

      <ModalAction>
        <Button type="button" variant="outline" onClick={() => onClose?.(null)}>
          {copy.cancelLabel}
        </Button>
        <Button type="submit" disabled={!isValid}>
          {copy.confirmLabel}
        </Button>
      </ModalAction>
    </form>
  );
}

export const showPbxSettingsModal = async ({
  copy,
  defaultValue,
}: ShowPbxSettingsModalOptions): Promise<PbxSettingsModalValue | null> => {
  return overlay.openAsync<PbxSettingsModalValue | null>(({ isOpen, close, unmount }) => (
    <Modal isOpen={isOpen} onExit={unmount} className="max-w-2xl">
      <PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={close} />
    </Modal>
  ));
};
