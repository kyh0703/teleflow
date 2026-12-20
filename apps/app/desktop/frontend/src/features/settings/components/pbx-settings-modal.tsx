import { overlay } from 'overlay-kit';
import { Dialogs } from '@wailsio/runtime';
import { Activity, FolderOpen, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { showPbxCheckToast, probePbxConnection } from '../pbx-probe';
import {
  formatPbxEndpoint,
  getPbxNatSettings,
  getPbxPort,
  getPbxSecuritySettings,
  getPbxWebSocketPath,
  isSecureSipTransport,
  isWebSocketTransport,
  parsePbxEndpoint,
  PBX_PEM_PATH_FIELDS,
  SIP_TRANSPORTS,
} from '../pbx-profile';
import { usePbxInstances, type PbxInstanceSettings } from '../store/app-settings-store';
import { isDeviceActive, useDeviceRegistrations } from '../hooks/use-device-registrations';
import { PbxDeviceRegistration, PbxStatuses } from './pbx-device-registration';

export type PbxSettingsModalValue = Omit<PbxInstanceSettings, 'id'>;

type PbxPemPathField = (typeof PBX_PEM_PATH_FIELDS)[number];

type ShowPbxSettingsModalOptions = {
  copy: PbxProfileCopy & { legacy: { convert: string; unlink: string; confirm: string } };
  profileId?: string;
  defaultValue: PbxSettingsModalValue;
};

export type PbxSubmission = {
  profile: PbxSettingsModalValue;
};

type PbxSettingsModalProps = ShowPbxSettingsModalOptions & {
  onClose?: (submission: PbxSubmission | null) => void;
};

type PbxFormValue = PbxSettingsModalValue & { endpoint: string; endpointHost: string; endpointPort: string };

function splitEndpoint(profile: PbxSettingsModalValue): PbxFormValue {
  const port = getPbxPort(profile.port, profile.transport);
  return {
    ...profile,
    port,
    endpointHost: profile.host,
    endpointPort: port,
    endpoint: formatPbxEndpoint(profile.host, profile.host.trim() ? port : ''),
  };
}

export function PbxSettingsModal({
  copy,
  profileId = '',
  defaultValue,
  onClose,
}: Readonly<PbxSettingsModalProps>) {
  const profiles = usePbxInstances();
  const { registrations, pendingIds } = useDeviceRegistrations(Boolean(profileId));
  const device = profileId && registrations.isFetchedAfterMount ? registrations.data?.[profileId] : undefined;
  const devicePending = Boolean(profileId && pendingIds.includes(profileId));
  const registrationActive = isDeviceActive(device);
  const registrationReady = !profileId || (registrations.isFetchedAfterMount && registrations.isSuccess);
  const detailProfile = useMemo<PbxInstanceSettings>(() => ({ id: profileId || 'new', ...defaultValue }), [defaultValue, profileId]);
  const [confirmedRemoval, setConfirmedRemoval] = useState('');
  const [probing, setProbing] = useState(false);
  const [isPickingFile, setIsPickingFile] = useState(false);
  const [failedPicker, setFailedPicker] = useState<PbxPemPathField | null>(null);
  const formDefaults = useMemo(() => splitEndpoint(defaultValue), [defaultValue]);
  const schema = useMemo(() => createPbxSettingsSchema(copy), [copy]);
  const {
    formState: { errors, isValid },
    getValues,
    handleSubmit,
    register,
    setError,
    setFocus,
    setValue,
    trigger,
    unregister,
    watch,
  } = useForm<PbxFormValue>({
    values: formDefaults,
    mode: 'onChange',
    resolver: (values, context, options) => {
      const endpoint = parsePbxEndpoint(values.endpoint ?? '');
      if (!endpoint || !endpoint.host.trim()) {
        return Promise.resolve({
          values: {},
          errors: { endpoint: { type: 'custom', message: copy.addressValidationMessage } },
        } as never);
      }
      const resolved: PbxSettingsModalValue = {
        name: values.name,
        host: endpoint.host,
        port: endpoint.port || getPbxPort('', values.transport),
        transport: values.transport,
        wsPath: values.wsPath,
        registerInterval: values.registerInterval,
        registrationPolicy: values.registrationPolicy,
        secondaryId: values.secondaryId,
        manualFailback: values.manualFailback,
        tlsServerName: values.tlsServerName,
        tlsCaFile: values.tlsCaFile,
        tlsCertFile: values.tlsCertFile,
        tlsKeyFile: values.tlsKeyFile,
        natBindIp: values.natBindIp,
        natSipIp: values.natSipIp,
        natSipPort: values.natSipPort,
        natMediaIp: values.natMediaIp,
        natSymmetricRtp: values.natSymmetricRtp,
      };
      return Promise.resolve(zodResolver(schema)(resolved as never, context as never, options as never)).then((result): never => {
        if ('errors' in result && Object.keys(result.errors).length) {
          const mapped: Record<string, { type: string; message?: string }> = {};
          for (const [key, issue] of Object.entries(result.errors)) {
            mapped[key === 'host' || key === 'port' ? 'endpoint' : key] = issue as { type: string; message?: string };
          }
          return { values, errors: mapped } as never;
        }
        return { values, errors: {} } as never;
      }) as never;
    },
  });
  const draft = watch();
  const selectedTransport = draft.transport;
  const isTls = isSecureSipTransport(selectedTransport);
  const parsedEndpoint = parsePbxEndpoint(draft.endpoint ?? '');
  const conversion = useMemo(() => {
    if (isSingleRegistration(defaultValue.registrationPolicy) && defaultValue.secondaryId === undefined && !defaultValue.manualFailback) return '';
    const linked = defaultValue.secondaryId && profiles.find(profile => profile.id === defaultValue.secondaryId);
    return linked ? `${copy.legacy.convert} ${copy.connection.backup}: ${linked.name || linked.host}` : copy.legacy.convert;
  }, [copy, defaultValue, profiles]);
  const dependents = useMemo(() => profileId ? profiles
    .filter(profile => profile.id !== profileId && profile.secondaryId === profileId)
    .map(profile => profile.name || profile.host).join(', ') : '', [profileId, profiles]);
  const editedHost = parsedEndpoint?.host ?? '';
  const editedPort = parsedEndpoint ? parsedEndpoint.port || getPbxPort('', selectedTransport) : '';
  const savedHost = defaultValue.host.trim();
  const savedPort = getPbxPort(defaultValue.port, defaultValue.transport);
  const savedWsPath = getPbxWebSocketPath(defaultValue.wsPath, defaultValue.transport) ?? '';
  const draftDirty = Boolean(
    editedHost !== savedHost || editedPort !== savedPort || selectedTransport !== defaultValue.transport ||
    (isWebSocketTransport(selectedTransport) && (getPbxWebSocketPath(draft.wsPath, selectedTransport) ?? '') !== savedWsPath) ||
    (isSecureSipTransport(selectedTransport) &&
      (draft.tlsCertFile?.trim() || '') !== (defaultValue.tlsCertFile ?? '') ||
      (draft.tlsKeyFile?.trim() || '') !== (defaultValue.tlsKeyFile ?? '') ||
      (draft.tlsCaFile?.trim() || '') !== (defaultValue.tlsCaFile ?? '') ||
      (draft.tlsServerName?.trim() || '') !== (defaultValue.tlsServerName ?? '')),
  );
  const unlink = dependents && (editedHost !== defaultValue.host || selectedTransport !== defaultValue.transport ||
    editedPort !== defaultValue.port || getPbxWebSocketPath(draft.wsPath, selectedTransport) !== defaultValue.wsPath);
  const removal = unlink ? `${conversion} ${copy.legacy.unlink} ${dependents}`.trimStart() : conversion;
  const endpointError = errors.endpoint?.message;

  useEffect(() => {
    setConfirmedRemoval('');
    setFailedPicker(null);
    setFocus('name', { shouldSelect: true });
    if (defaultValue.host || defaultValue.port || isSecureSipTransport(defaultValue.transport) || defaultValue.wsPath) void trigger();
  }, [defaultValue, setFocus, trigger]);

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

  const formValid = isValid && !errors.endpoint && Object.keys(errors).length === 0;
  const handleTest = async () => {
    if (!formValid) return;
    const values = getValues();
    const endpoint = parsePbxEndpoint(values.endpoint ?? '');
    if (!endpoint) return;
    setProbing(true);
    try {
      const check = await probePbxConnection({
        host: endpoint.host,
        port: endpoint.port || getPbxPort('', values.transport),
        transport: values.transport,
        wsPath: values.wsPath,
        natBindIp: getPbxNatSettings(defaultValue).natBindIp,
        ...getPbxSecuritySettings(values.transport, values),
      });
      showPbxCheckToast(copy.connection, check, values.name.trim() || undefined);
    } finally {
      setProbing(false);
    }
  };

  const canSave = formValid && (!removal || confirmedRemoval === removal) && !isPickingFile && !registrationActive && !devicePending && registrationReady;
  const handleConfirm = (draft: PbxFormValue) => {
    if (!canSave) return;
    const endpoint = parsePbxEndpoint(draft.endpoint ?? '');
    if (!endpoint) {
      setError('endpoint', { message: copy.addressValidationMessage });
      return;
    }
    onClose?.({
      profile: {
        name: draft.name.trim() || defaultValue.name,
        host: endpoint.host,
        port: getPbxPort(endpoint.port, draft.transport),
        transport: draft.transport,
        wsPath: getPbxWebSocketPath(draft.wsPath, draft.transport),
        registerInterval: defaultValue.registerInterval,
        registrationPolicy: 'single',
        ...getPbxSecuritySettings(draft.transport, draft),
        ...getPbxNatSettings(defaultValue),
      },
    });
  };

  return (
    <form noValidate className="min-w-0" onSubmit={handleSubmit(handleConfirm)}>
      <div className="space-y-3.5">
        {profileId && (
          <PbxStatuses profile={detailProfile} status={device} loading={!registrations.isFetchedAfterMount}
            unavailable={registrations.isError} monitoringActive={registrationActive} />
        )}
        <fieldset disabled={registrationActive || !registrationReady} className="min-w-0 space-y-3.5">
        <div className="grid min-w-0 gap-3 sm:grid-cols-6">
          <div className="min-w-0 space-y-1.5 sm:col-span-2">
            <Label htmlFor="pbx-modal-name">{copy.nameLabel}</Label>
            <Input id="pbx-modal-name" {...register('name')} />
          </div>

          <div className="min-w-0 space-y-1.5 sm:col-span-4">
            <Label htmlFor="pbx-modal-endpoint">{copy.addressLabel}</Label>
            <Input
              id="pbx-modal-endpoint"
              className="font-mono"
              autoComplete="off"
              spellCheck={false}
              placeholder={copy.endpointPlaceholder}
              aria-required="true"
              aria-invalid={Boolean(endpointError)}
              aria-describedby={endpointError ? 'pbx-modal-endpoint-error' : undefined}
              {...register('endpoint')}
            />
            {endpointError && (
              <p id="pbx-modal-endpoint-error" className="text-xs text-destructive" aria-live="polite">{endpointError}</p>
            )}
          </div>

          <div className="min-w-0 space-y-1.5 sm:col-span-2">
            <Label htmlFor="pbx-modal-transport">{copy.transportLabel}</Label>
            <Select
              value={selectedTransport}
              onValueChange={(value) => {
                const transport = value as PbxSettingsModalValue['transport'];
                const endpoint = parsePbxEndpoint(getValues('endpoint'));
                if (endpoint?.host && (!endpoint.port || endpoint.port === getPbxPort(undefined, selectedTransport))) {
                  setValue('endpoint', formatPbxEndpoint(endpoint.host, getPbxPort(undefined, transport)), { shouldDirty: true });
                }
                if (!isSecureSipTransport(transport)) {
                  unregister([...PBX_PEM_PATH_FIELDS, 'tlsServerName']);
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

        </fieldset>

        {profileId && (
          <div className="border-t pt-3">
            <PbxDeviceRegistration profile={detailProfile} status={device} pending={devicePending}
              canRegister={registrationReady && !draftDirty} draftDirty={draftDirty} />
          </div>
        )}

        <section aria-label={copy.connection.heading} className="space-y-1.5 rounded-lg border-t pt-3">
          {formValid && <p className="select-text font-mono text-xs wrap-anywhere">
            {copy.connection.heading} → {selectedTransport} · {editedHost}:{editedPort}{getPbxWebSocketPath(draft.wsPath, selectedTransport)}
          </p>}
          <p className="text-xs leading-5 text-muted-foreground">{copy.connection.scope}</p>
          <Button type="button" variant="outline" size="sm" disabled={!formValid || isPickingFile || probing || registrationActive || devicePending || !registrationReady} onClick={() => void handleTest()}>
            <Activity aria-hidden="true" />
            {probing ? copy.connection.checking : copy.connection.check}
          </Button>
        </section>
      </div>

      <div className="sticky bottom-0 z-10 mt-3 flex flex-wrap items-center justify-end gap-2 border-t bg-card py-3">
        <Button type="button" variant="ghost" className="mr-auto" onClick={() => onClose?.(null)}>
          {copy.cancelLabel}
        </Button>
        <Button type="submit" disabled={!canSave}>
          {copy.confirmLabel}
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
