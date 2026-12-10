import { overlay } from 'overlay-kit';
import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Modal, ModalAction } from '@/components/modal/modal';
import type { PbxSettingsModalCopy } from '@/lib/i18n/messages';
import {
  getPbxNatSettings,
  getPbxPort,
  getPbxSecuritySettings,
  isPbxPemPath,
  parsePbxNatIp,
  parsePbxNatPort,
  PBX_PEM_PATH_FIELDS,
  SIP_TRANSPORTS,
} from '../pbx-profile';
import type { PbxInstanceSettings } from '../store/app-settings-store';

export type PbxSettingsModalValue = Omit<PbxInstanceSettings, 'id'>;

type PbxSettingsModalProps = {
  copy: PbxSettingsModalCopy;
  defaultValue: PbxSettingsModalValue;
  onClose?: (value: PbxSettingsModalValue | null) => void;
};

type ShowPbxSettingsModalOptions = {
  copy: PbxSettingsModalCopy;
  defaultValue: PbxSettingsModalValue;
};

function isValidPbxAddress(value: string): boolean {
  if (/^[\d.]+$/.test(value)) {
    const octets = value.split('.');
    return octets.length === 4 && octets.every((octet) => /^\d+$/.test(octet) && Number(octet) <= 255);
  }

  const name = value.endsWith('.') ? value.slice(0, -1) : value;
  return name.length <= 253 && name.split('.').every((label) =>
    /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label)
  );
}

function normalizeNumericInput(value: string): string {
  return value.replace(/[^\d]/g, '');
}

function createPbxSettingsSchema(copy: PbxSettingsModalCopy) {
  const natIp = z.string().trim().refine((value) => !value || parsePbxNatIp(value) !== undefined, copy.nat.ipInvalid).optional();

  return z.object({
    name: z.string(),
    host: z.string().trim().refine(isValidPbxAddress, copy.addressValidationMessage),
    port: z.string(),
    transport: z.enum(SIP_TRANSPORTS),
    registerInterval: z.string(),
    tlsServerName: z.string().trim().optional(),
    tlsCaFile: z.string().trim().optional(),
    tlsCertFile: z.string().trim().optional(),
    tlsKeyFile: z.string().trim().optional(),
    srtp: z.boolean().optional(),
    natBindIp: natIp,
    natSipIp: natIp,
    natSipPort: z.string().trim().refine((value) => !value || parsePbxNatPort(value) !== undefined, copy.nat.portInvalid).optional(),
    natMediaIp: natIp,
    natSymmetricRtp: z.boolean().optional(),
  }).superRefine((draft, ctx) => {
    if (draft.natSipPort && !draft.natSipIp && parsePbxNatPort(draft.natSipPort) !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['natSipPort'], message: copy.nat.portRequiresSipIp });
    }

    if (draft.transport !== 'TLS') return;

    if (draft.tlsServerName && !isValidPbxAddress(draft.tlsServerName)) {
      ctx.addIssue({ code: 'custom', path: ['tlsServerName'], message: copy.addressValidationMessage });
    }

    for (const field of PBX_PEM_PATH_FIELDS) {
      const path = draft[field];
      if (!path && field !== 'tlsCaFile') {
        ctx.addIssue({ code: 'custom', path: [field], message: copy.security.filePathRequired });
      } else if (path && !isPbxPemPath(path)) {
        ctx.addIssue({ code: 'custom', path: [field], message: copy.security.filePathInvalid });
      }
    }
  });
}

export function PbxSettingsModal({
  copy,
  defaultValue,
  onClose,
}: Readonly<PbxSettingsModalProps>) {
  const schema = useMemo(() => createPbxSettingsSchema(copy), [copy]);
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
  const isTls = selectedTransport === 'TLS';
  const srtp = watch('srtp') === true;
  const symmetricRtp = watch('natSymmetricRtp') === true;
  const portField = register('port');
  const registerIntervalField = register('registerInterval');

  useEffect(() => {
    setFocus('name', { shouldSelect: true });
  }, [setFocus]);

  const handleConfirm = (draft: PbxSettingsModalValue) => {
    onClose?.({
      name: draft.name.trim() || defaultValue.name,
      host: draft.host.trim(),
      port: getPbxPort(draft.port, draft.transport),
      transport: draft.transport,
      registerInterval: draft.registerInterval.trim() || defaultValue.registerInterval,
      ...getPbxSecuritySettings(draft.transport, draft),
      ...getPbxNatSettings(draft),
    });
  };

  return (
    <form onSubmit={handleSubmit(handleConfirm)}>
      <div className="space-y-4">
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
              placeholder={getPbxPort(undefined, selectedTransport)}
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
                const transport = value as PbxSettingsModalValue['transport'];
                if (transport !== 'TLS') setValue('srtp', false, { shouldDirty: true });
                setValue('transport', transport, {
                  shouldDirty: true,
                  shouldValidate: true,
                });
              }}
            >
              <SelectTrigger id="pbx-modal-transport">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SIP_TRANSPORTS.map((transport) => (
                  <SelectItem key={transport} value={transport}>{transport}</SelectItem>
                ))}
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

        <fieldset className="min-w-0 space-y-3 border-t border-border pt-3">
          <legend className="pr-2 text-sm font-semibold text-foreground">{copy.nat.title}</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            {([
              ['natBindIp', copy.nat.bindIpLabel, copy.nat.bindIpHint],
              ['natMediaIp', copy.nat.mediaIpLabel, copy.nat.mediaIpHint],
              ['natSipIp', copy.nat.sipIpLabel, copy.nat.sipIpHint],
              ['natSipPort', copy.nat.sipPortLabel, copy.nat.sipPortHint],
            ] as const).map(([field, label, hint]) => {
              const id = `pbx-modal-${field}`;
              const error = errors[field]?.message;
              return (
                <div key={field} className="space-y-2">
                  <Label htmlFor={id}>{label}</Label>
                  <Input
                    id={id}
                    autoComplete="off"
                    spellCheck={false}
                    inputMode={field === 'natSipPort' ? 'numeric' : undefined}
                    aria-invalid={Boolean(error)}
                    aria-describedby={`${id}-help`}
                    {...register(field, field === 'natSipIp' ? { deps: 'natSipPort' } : undefined)}
                  />
                  <p id={`${id}-help`} className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} aria-live="polite">
                    {error || hint}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
            <div className="space-y-1">
              <Label htmlFor="pbx-modal-symmetric-rtp">{copy.nat.symmetricRtpLabel}</Label>
              <p id="pbx-modal-symmetric-rtp-help" className="text-xs text-muted-foreground">
                {copy.nat.symmetricRtpHint}
              </p>
            </div>
            <Switch
              id="pbx-modal-symmetric-rtp"
              checked={symmetricRtp}
              aria-describedby="pbx-modal-symmetric-rtp-help"
              onCheckedChange={(checked) => setValue('natSymmetricRtp', checked, { shouldDirty: true })}
            />
          </div>
        </fieldset>

        {isTls && (
          <fieldset className="space-y-3 border-t border-border pt-3">
            <legend className="pr-2 text-sm font-semibold text-foreground">{copy.security.title}</legend>
            <p className="text-xs text-muted-foreground">{copy.security.fileHint}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {([
                ['tlsCertFile', copy.security.certFileLabel],
                ['tlsKeyFile', copy.security.keyFileLabel],
                ['tlsCaFile', copy.security.caFileLabel, copy.security.caFileHint],
                ['tlsServerName', copy.security.serverNameLabel, copy.security.serverNameHint],
              ] as const).map(([field, label, hint]) => {
                const id = `pbx-modal-${field}`;
                const error = errors[field]?.message;
                return (
                  <div key={field} className="space-y-2">
                    <Label htmlFor={id}>{label}</Label>
                    <Input
                      id={id}
                      autoComplete="off"
                      spellCheck={false}
                      aria-required={field === 'tlsCertFile' || field === 'tlsKeyFile'}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error || hint ? `${id}-help` : undefined}
                      {...register(field)}
                    />
                    {(error || hint) && (
                      <p id={`${id}-help`} className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                        {error || hint}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </fieldset>
        )}

        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
          <div className="space-y-1">
            <Label htmlFor="pbx-modal-srtp">{copy.security.srtpLabel}</Label>
            <p id="pbx-modal-srtp-help" className="text-xs text-muted-foreground">
              {isTls ? copy.security.srtpHint : copy.security.srtpRequiresTls}
            </p>
          </div>
          <Switch
            id="pbx-modal-srtp"
            disabled={!isTls}
            checked={isTls && srtp}
            aria-describedby="pbx-modal-srtp-help"
            onCheckedChange={(checked) => setValue('srtp', checked, { shouldDirty: true })}
          />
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
    <Modal isOpen={isOpen} title={copy.title} onExit={unmount} className="max-h-[calc(100dvh-2rem)] max-w-2xl justify-start overflow-y-auto">
      <PbxSettingsModal copy={copy} defaultValue={defaultValue} onClose={close} />
    </Modal>
  ));
};
