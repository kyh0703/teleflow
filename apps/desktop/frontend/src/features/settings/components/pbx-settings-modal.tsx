import { overlay } from 'overlay-kit';
import { Dialogs } from '@wailsio/runtime';
import { ArrowRight, FolderOpen, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Disclosure } from '@/components/ui/disclosure';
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
import { Modal } from '@/components/modal/modal';
import { isSingleRegistration } from '../pbx-redundancy';
import { createPbxSettingsSchema, type PbxProfileCopy } from '../pbx-settings-schema';
import { PbxConnection, testPbxConnection, type PbxCheck } from './pbx-connection';
import {
  getPbxNatSettings,
  getPbxPort,
  getPbxSecuritySettings,
  getPbxWebSocketPath,
  isSecureSipTransport,
  isWebSocketTransport,
  PBX_PEM_PATH_FIELDS,
  SIP_TRANSPORTS,
} from '../pbx-profile';
import { usePbxInstances, type PbxInstanceSettings } from '../store/app-settings-store';

export type PbxSettingsModalValue = Omit<PbxInstanceSettings, 'id'>;

type PbxPemPathField = (typeof PBX_PEM_PATH_FIELDS)[number];

type ShowPbxSettingsModalOptions = {
  copy: PbxProfileCopy & { legacy: { convert: string; unlink: string; confirm: string } };
  profileId?: string;
  defaultValue: PbxSettingsModalValue;
  initialCheck?: PbxCheck;
};

type PbxSubmission = {
  profile: PbxSettingsModalValue;
  setupCall: boolean;
  check?: PbxCheck;
};

type PbxSettingsModalProps = ShowPbxSettingsModalOptions & {
  onClose?: (submission: PbxSubmission | null) => void;
};

export function PbxSettingsModal({
  copy,
  profileId = '',
  defaultValue,
  initialCheck,
  onClose,
}: Readonly<PbxSettingsModalProps>) {
  const [check, setCheck] = useState(initialCheck);
  const profiles = usePbxInstances();
  const [confirmedRemoval, setConfirmedRemoval] = useState('');
  const schema = useMemo(() => createPbxSettingsSchema(copy), [copy]);
  const [isPickingFile, setIsPickingFile] = useState(false);
  const [failedPicker, setFailedPicker] = useState<PbxPemPathField | null>(null);
  const {
    formState: { errors, isValid },
    getValues,
    handleSubmit,
    register,
    setFocus,
    setValue,
    trigger,
    unregister,
    watch,
  } = useForm<PbxSettingsModalValue>({
    values: defaultValue,
    mode: 'onChange',
    resolver: zodResolver(schema),
  });
  const draft = watch();
  const selectedTransport = draft.transport;
  const isTls = isSecureSipTransport(selectedTransport);
  const srtp = draft.srtp === true;
  const symmetricRtp = draft.natSymmetricRtp === true;
  const conversion = useMemo(() => {
    if (isSingleRegistration(defaultValue.registrationPolicy) && defaultValue.secondaryId === undefined && !defaultValue.manualFailback) return '';
    const linked = defaultValue.secondaryId && profiles.find(profile => profile.id === defaultValue.secondaryId);
    return linked ? `${copy.legacy.convert} ${copy.connection.backup}: ${linked.name || linked.host}` : copy.legacy.convert;
  }, [copy, defaultValue, profiles]);
  const dependents = useMemo(() => profileId ? profiles
    .filter(profile => profile.id !== profileId && profile.secondaryId === profileId)
    .map(profile => profile.name || profile.host).join(', ') : '', [profileId, profiles]);
  const unlink = dependents && (draft.host.trim() !== defaultValue.host || selectedTransport !== defaultValue.transport ||
    getPbxPort(draft.port, selectedTransport) !== defaultValue.port || getPbxWebSocketPath(draft.wsPath, selectedTransport) !== defaultValue.wsPath);
  const removal = unlink ? `${conversion} ${copy.legacy.unlink} ${dependents}`.trimStart() : conversion;

  useEffect(() => {
    setCheck(initialCheck);
    setConfirmedRemoval('');
    setFailedPicker(null);
    setFocus('name', { shouldSelect: true });
    if (defaultValue.host || defaultValue.port || isSecureSipTransport(defaultValue.transport) || defaultValue.wsPath) void trigger();
  }, [defaultValue, initialCheck, setFocus, trigger]);

  useEffect(() => {
    const subscription = watch((_, { name, type }) => {
      if (name && type !== 'blur') setCheck(undefined);
    });
    return () => subscription.unsubscribe();
  }, [watch]);

  const handleTest = () => {
    const profile = schema.safeParse(getValues());
    if (profile.success) void testPbxConnection(profile.data, setCheck);
  };

  const browsePemFile = async (field: PbxPemPathField, title: string) => {
    setFailedPicker(null);
    setIsPickingFile(true);
    try {
      const path = await Dialogs.OpenFile({
        Title: title,
        CanChooseFiles: true,
        CanChooseDirectories: false,
        AllowsMultipleSelection: false,
      });
      if (path) {
        setValue(field, path, { shouldValidate: true, shouldDirty: true, shouldTouch: true });
      }
    } catch {
      setFailedPicker(field);
    } finally {
      setIsPickingFile(false);
    }
  };

  const canSave = isValid && (!removal || confirmedRemoval === removal) && !isPickingFile && check?.status !== 'checking';
  const [showNat, setShowNat] = useState(() => Object.values(getPbxNatSettings(defaultValue)).some(Boolean));
  const natError = errors.natBindIp || errors.natMediaIp || errors.natSipIp || errors.natSipPort;

  const handleConfirm = (draft: PbxSettingsModalValue, setupCall: boolean) => {
    if (!canSave) return;
    onClose?.({
      setupCall,
      profile: {
        name: draft.name.trim() || defaultValue.name,
        host: draft.host,
        port: getPbxPort(draft.port, draft.transport),
        transport: draft.transport,
        wsPath: getPbxWebSocketPath(draft.wsPath, draft.transport),
        registerInterval: draft.registerInterval,
        registrationPolicy: 'single',
        ...getPbxSecuritySettings(draft.transport, draft),
        ...getPbxNatSettings(draft),
      },
      check,
    });
  };

  return (
    <form className="min-w-0" onSubmit={handleSubmit(draft => handleConfirm(draft, false))}>
      <div className="space-y-3.5">
        <div className="grid min-w-0 gap-3 sm:grid-cols-6">
          <div className="min-w-0 space-y-1.5 sm:col-span-2">
            <Label htmlFor="pbx-modal-name">{copy.nameLabel}</Label>
            <Input
              id="pbx-modal-name"
              {...register('name')}
            />
          </div>

          <div className="min-w-0 space-y-1.5 sm:col-span-4">
            <Label htmlFor="pbx-modal-host">{copy.addressLabel}</Label>
            <Input
              id="pbx-modal-host"
              className="font-mono"
              autoComplete="off"
              spellCheck={false}
              placeholder={copy.addressPlaceholder}
              aria-required="true"
              aria-invalid={Boolean(errors.host)}
              aria-describedby={errors.host ? 'pbx-modal-host-error' : undefined}
              {...register('host')}
            />
            {errors.host?.message && (
              <p id="pbx-modal-host-error" className="text-xs text-destructive" aria-live="polite">{errors.host.message}</p>
            )}
          </div>

          <div className="min-w-0 space-y-1.5 sm:col-span-2">
            <Label htmlFor="pbx-modal-transport">{copy.transportLabel}</Label>
            <Select
              value={selectedTransport}
              onValueChange={(value) => {
                const transport = value as PbxSettingsModalValue['transport'];
                const port = getValues('port');
                if (port) setValue('port', getPbxPort(port, transport, selectedTransport), { shouldDirty: true });
                if (!isSecureSipTransport(transport)) {
                  unregister([...PBX_PEM_PATH_FIELDS, 'tlsServerName', 'srtp']);
                  setFailedPicker(null);
                }
                if (!isWebSocketTransport(transport)) unregister('wsPath');
                setValue('transport', transport, { shouldDirty: true });
                void trigger();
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

          <div className="min-w-0 space-y-1.5 sm:col-span-2">
            <Label htmlFor="pbx-modal-port">{copy.portLabel}</Label>
            <Input
              id="pbx-modal-port"
              inputMode="numeric"
              placeholder={getPbxPort(undefined, selectedTransport)}
              aria-invalid={Boolean(errors.port)}
              aria-describedby={errors.port ? 'pbx-modal-port-error' : undefined}
              {...register('port')}
            />
            {errors.port?.message && (
              <p id="pbx-modal-port-error" className="text-xs text-destructive" aria-live="polite">{errors.port.message}</p>
            )}
          </div>

          <div className="min-w-0 space-y-1.5 sm:col-span-2">
            <Label htmlFor="pbx-modal-register-interval">{copy.registerIntervalLabel}</Label>
            <Input
              id="pbx-modal-register-interval"
              inputMode="numeric"
              placeholder="300"
              aria-invalid={Boolean(errors.registerInterval)}
              aria-required="true"
              aria-describedby="pbx-modal-register-interval-help"
              {...register('registerInterval')}
            />
            <p
              id="pbx-modal-register-interval-help"
              className={errors.registerInterval ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
              aria-live="polite"
            >
              {errors.registerInterval?.message || copy.connection.intervalHint}
            </p>
          </div>

          {isWebSocketTransport(selectedTransport) && (
            <div className="space-y-2 sm:col-span-6">
              <Label htmlFor="pbx-modal-ws-path">{copy.connection.wsPathLabel}</Label>
              <Input
                id="pbx-modal-ws-path"
                autoComplete="off"
                spellCheck={false}
                placeholder="/"
                aria-invalid={Boolean(errors.wsPath)}
                aria-describedby="pbx-modal-ws-path-help"
                {...register('wsPath')}
              />
              <p
                id="pbx-modal-ws-path-help"
                className={errors.wsPath ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
                aria-live="polite"
              >
                {errors.wsPath?.message || copy.connection.wsPathHint}
              </p>
            </div>
          )}
        </div>

        {removal && (
          <div className="space-y-2 rounded-lg border border-destructive/40 p-3">
            <p id="pbx-removal-warning" className="text-xs leading-5 wrap-anywhere" role="alert">{removal}</p>
            <label className="flex cursor-pointer items-start gap-2 text-sm font-medium">
              <Checkbox className="mt-0.5" aria-describedby="pbx-removal-warning" required checked={confirmedRemoval === removal}
                onCheckedChange={checked => setConfirmedRemoval(checked ? removal : '')} />
              {copy.legacy.confirm}
            </label>
          </div>
        )}

        <Disclosure title={copy.nat.title} open={showNat || Boolean(natError)} onOpenChange={setShowNat}
          className="min-w-0 space-y-3 border-t border-border pt-3" triggerClassName="operator-section-title rounded-sm" contentClassName="space-y-3">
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
        </Disclosure>

        {isTls && (
          <fieldset className="min-w-0 space-y-3 border-t border-border pt-3">
            <legend className="operator-section-title flex items-center gap-1.5 pr-3">
              <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />{copy.security.title}
            </legend>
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
                const isPemPath = field !== 'tlsServerName';
                const browseLabel = `${copy.security.chooseFileLabel}: ${label}`;
                const pickerFailed = failedPicker === field;
                const description = [
                  error || hint ? `${id}-help` : '',
                  pickerFailed ? `${id}-picker-error` : '',
                ].filter(Boolean).join(' ');
                return (
                  <div key={field} className="space-y-2">
                    <Label htmlFor={id}>{label}</Label>
                    <div className="flex min-w-0 gap-2">
                      <Input
                        id={id}
                        autoComplete="off"
                        spellCheck={false}
                        aria-required={field === 'tlsCertFile' || field === 'tlsKeyFile'}
                        aria-invalid={Boolean(error)}
                        aria-describedby={description || undefined}
                        {...register(field, { onChange: () => {
                          if (pickerFailed) setFailedPicker(null);
                        } })}
                      />
                      {isPemPath && (
                        <Button
                          type="button"
                          variant="outline"
                          className="shrink-0"
                          aria-label={browseLabel}
                          disabled={isPickingFile}
                          onClick={() => void browsePemFile(field, browseLabel)}
                        >
                          <FolderOpen aria-hidden="true" />{copy.security.chooseFileLabel}
                        </Button>
                      )}
                    </div>
                    {(error || hint) && (
                      <p id={`${id}-help`} aria-live="polite" className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                        {error || hint}
                      </p>
                    )}
                    {pickerFailed && (
                      <p id={`${id}-picker-error`} role="alert" className="text-xs text-destructive">
                        {copy.security.filePickerError}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </fieldset>
        )}

        <div className="flex items-center justify-between gap-4 border-t pt-3">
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

        <section aria-label={copy.connection.heading} className="space-y-1.5 rounded-lg bg-muted px-3 py-2.5">
          {isValid && <p className="select-text font-mono text-xs wrap-anywhere">
            {copy.connection.heading} → {selectedTransport} · {draft.host.trim()}:{getPbxPort(draft.port, selectedTransport)}{getPbxWebSocketPath(draft.wsPath, selectedTransport)}
          </p>}
          <p className="text-xs leading-5 text-muted-foreground">{copy.connection.scope}</p>
          <PbxConnection copy={copy.connection} check={check} disabled={!isValid || isPickingFile} onTest={handleTest} />
        </section>
      </div>

      <div className="sticky bottom-0 z-10 mt-3 flex flex-wrap items-center justify-end gap-2 border-t bg-card py-3">
        <Button type="button" variant="ghost" className="mr-auto" onClick={() => onClose?.(null)}>
          {copy.cancelLabel}
        </Button>
        <Button type="submit" variant="outline" disabled={!canSave}>
          {copy.confirmLabel}
        </Button>
        <Button type="button" disabled={!canSave} onClick={handleSubmit(draft => handleConfirm(draft, true))}>
          {copy.connection.saveAndSetup}<ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </form>
  );
}

export const showPbxSettingsModal = (options: ShowPbxSettingsModalOptions) => {
  return overlay.openAsync<PbxSubmission | null>(({ isOpen, close, unmount }) => (
    <Modal
      isOpen={isOpen}
      title={options.copy.title}
      description={options.copy.connection.setupIntro}
      onExit={() => { close(null); unmount(); }}
      className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-1.5rem)] min-w-0 max-w-2xl scroll-pb-24 justify-start gap-4 overflow-y-auto rounded-xl p-4 pb-0 wrap-anywhere sm:rounded-xl sm:px-5 [&>div:first-child]:pr-6 [&>div:first-child>p]:text-[13px] [&>div:first-child>p]:text-muted-foreground"
    >
      <PbxSettingsModal {...options} onClose={result => { close(result); unmount(); }} />
    </Modal>
  ));
};
