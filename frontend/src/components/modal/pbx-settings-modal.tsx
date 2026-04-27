import { overlay } from 'overlay-kit';
import { useEffect, useRef, useState } from 'react';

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

import { Modal, ModalAction } from './modal';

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

function normalizeNumericInput(value: string): string {
  return value.replace(/[^\d]/g, '');
}

export function PbxSettingsModal({
  copy,
  defaultValue,
  onClose,
}: Readonly<PbxSettingsModalProps>) {
  const [draft, setDraft] = useState<PbxSettingsModalValue>(defaultValue);
  const nameRef = useRef<HTMLInputElement>(null);
  const isAddressValid = isValidIPv4(draft.host);

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);

  const handleSubmit = () => {
    if (!isAddressValid) {
      return;
    }

    onClose?.({
      name: draft.name.trim() || defaultValue.name,
      host: draft.host.trim(),
      port: draft.port.trim() || defaultValue.port,
      transport: draft.transport,
      registerInterval: draft.registerInterval.trim() || defaultValue.registerInterval,
    });
  };

  return (
    <>
      <div className="space-y-4">
        <h2 className="text-xl font-semibold">{copy.title}</h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="pbx-modal-name">{copy.nameLabel}</Label>
            <Input
              id="pbx-modal-name"
              ref={nameRef}
              value={draft.name}
              onChange={(event) => {
                setDraft((current) => ({ ...current, name: event.target.value }));
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleSubmit();
                }
              }}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pbx-modal-host">{copy.addressLabel}</Label>
            <Input
              id="pbx-modal-host"
              value={draft.host}
              placeholder={copy.addressPlaceholder}
              aria-invalid={!isAddressValid}
              onChange={(event) => {
                setDraft((current) => ({ ...current, host: event.target.value }));
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleSubmit();
                }
              }}
            />
            {!isAddressValid ? (
              <p className="text-xs text-destructive">{copy.addressValidationMessage}</p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="pbx-modal-port">{copy.portLabel}</Label>
            <Input
              id="pbx-modal-port"
              value={draft.port}
              inputMode="numeric"
              placeholder="5060"
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  port: normalizeNumericInput(event.target.value),
                }));
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleSubmit();
                }
              }}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pbx-modal-transport">{copy.transportLabel}</Label>
            <Select
              value={draft.transport}
              onValueChange={(value) => {
                setDraft((current) => ({
                  ...current,
                  transport: value === 'TCP' ? 'TCP' : 'UDP',
                }));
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
              value={draft.registerInterval}
              inputMode="numeric"
              placeholder="300"
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  registerInterval: normalizeNumericInput(event.target.value),
                }));
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleSubmit();
                }
              }}
            />
          </div>
        </div>
      </div>

      <ModalAction>
        <Button variant="outline" onClick={() => onClose?.(null)}>
          {copy.cancelLabel}
        </Button>
        <Button onClick={handleSubmit} disabled={!isAddressValid}>
          {copy.confirmLabel}
        </Button>
      </ModalAction>
    </>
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
