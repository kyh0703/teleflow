import { useId, useState, type FormEvent } from 'react';
import { overlay } from 'overlay-kit';
import { Modal, ModalAction } from '@/components/modal/modal';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogDescription } from '@/components/ui/dialog';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { AudioSourcePicker } from '../builder/components/properties/audio-source-picker';
import type { CommandNodeData } from '../builder/types/scenario';
import type { ScenarioCreateModalCopy } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import {
  getPbxPemPathIssue, getPbxPort, getPbxWebSocketPath, isSecureSipTransport, isValidWebSocketPath,
  isWebSocketTransport, PBX_PEM_PATH_FIELDS, SIP_TRANSPORTS,
} from '@/features/settings/pbx-profile';
import type { CreateScenarioFromTemplate } from '../../../../bindings/teleflow/apps/app/desktop/app';
import { Field, selectClassName, WebSocketTemplateFields } from './scenario-fields';
import { PbxCallTemplateFields } from './pbx-call-template-fields';
import {
  buildPbxCallTemplateRequest, defaultPbxCallTemplate, isPbxCallKind, samePbxEndpoint, validatePbxCallTemplate,
  type PbxCallTemplateState,
} from './pbx-call-template';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';

type ScenarioKind = keyof ScenarioCreateModalCopy['kinds'];
type TemplateRequest = Parameters<typeof CreateScenarioFromTemplate>[0];
type CreateScenarioResult =
  | { kind: 'empty'; name: string }
  | (TemplateRequest & { kind: Exclude<ScenarioKind, 'empty'> });

function isWebSocketTemplate(kind: ScenarioKind) {
  return kind === 'ws-incoming' || kind === 'ws-outgoing';
}

function readTemplateRequest(
  kind: Exclude<ScenarioKind, 'empty'>,
  name: string,
  form: HTMLFormElement,
): CreateScenarioResult {
  const data = new FormData(form);
  const value = (field: string) => String(data.get(field) ?? '');

  if (isWebSocketTemplate(kind)) {
    const transport = value('transport');
    return {
      kind, name, transport,
      extension: value('extension'),
      wsPeerDn: value('wsPeerDn'),
      wsWebRTC: data.has('wsWebRTC'),
      localPort: Number(value('localPort')),
      wsPath: getPbxWebSocketPath(value('wsPath'), transport),
      ...(transport === 'WSS' && {
        tlsCertFile: value('tlsCertFile').trim(),
        tlsKeyFile: value('tlsKeyFile').trim(),
      }),
    };
  }
  if (kind === 'local-dtmf') {
    return { kind, name, dtmfMode: value('dtmfMode') };
  }
  if (kind === 'local-prack') {
    return { kind, name };
  }
  if (kind === 'local-session-timer') {
    return {
      kind,
      name,
      sessionExpires: Number(value('sessionExpires')),
      sessionMinSE: Number(value('sessionMinSE')),
      skipSessionRefresh: data.has('skipSessionRefresh'),
    };
  }
  if (kind === 'local-transfer' || kind === 'local-hold-resume') {
    return { kind, name, audioPath: value('audioPath').trim() };
  }

  const request: TemplateRequest & { kind: typeof kind } = {
    kind,
    name,
    pbxHost: value('pbxHost').trim(),
    pbxPort: Number(value('pbxPort')),
    transport: value('transport'),
    targetNumber: value('targetNumber').trim(),
    callerNumber: value('callerNumber'),
  };
  const transport = value('transport').toUpperCase();
  if (isWebSocketTransport(transport)) {
    request.wsPath = getPbxWebSocketPath(value('wsPath'), transport);
  }
  if (isSecureSipTransport(transport)) {
    request.tlsServerName = value('tlsServerName').trim();
    request.tlsCertFile = value('tlsCertFile').trim();
    request.tlsKeyFile = value('tlsKeyFile').trim();
    request.tlsCaFile = value('tlsCaFile').trim();
    request.srtp = data.has('srtp');
  }
  if (kind === 'trunk-load') {
    request.cps = Number(value('cps'));
    request.concurrency = Number(value('concurrency'));
    request.totalCalls = Number(value('totalCalls'));
    request.callDurationSeconds = Number(value('callDurationSeconds'));
    request.measureRtp = data.has('measureRtp');
    if (value('builtinAudio')) request.builtinAudio = value('builtinAudio');
    if (value('audioPath')) request.audioPath = value('audioPath');
    return request;
  }

  const authId = value('authId').trim();
  const authPassword = value('authPassword');
  request.extension = value('extension');
  if (authId) request.authId = authId;
  if (authPassword) request.authPassword = authPassword;

  if (kind === 'ivr-handoff') {
    request.digit = value('digit').toUpperCase();
    request.dtmfMode = value('dtmfMode');
    return request;
  }

  const primaryAuthId = value('primaryAuthId').trim();
  const primaryAuthPassword = value('primaryAuthPassword');
  request.primaryExtension = value('primaryExtension');
  if (primaryAuthId) request.primaryAuthId = primaryAuthId;
  if (primaryAuthPassword) request.primaryAuthPassword = primaryAuthPassword;
  if (kind === 'no-answer-failover') request.ringSeconds = Number(value('ringSeconds'));
  return request;
}

function CreateScenarioForm({ copy, onClose }: {
  copy: ScenarioCreateModalCopy;
  onClose: (result: CreateScenarioResult | null) => void;
}) {
  const [kind, setKind] = useState<ScenarioKind>('empty');
  const { messages, locale } = useI18n();
  const [audio, setAudio] = useState<Pick<CommandNodeData, 'builtinAudio' | 'filePath'>>({});
  const { security } = messages.settingsSip;
  const [transport, setTransport] = useState('udp');
  const [port, setPort] = useState(getPbxPort('', transport));
  const pemLabels = { tlsCaFile: security.caFileLabel, tlsCertFile: security.certFileLabel, tlsKeyFile: security.keyFileLabel };
  const [name, setName] = useState('');
  const helpId = useId();
  const trimmedName = name.trim();
  const profiles = usePbxInstances();
  const [pbxCall, setPbxCall] = useState<PbxCallTemplateState>(() => defaultPbxCallTemplate());
  const isPbxCall = isPbxCallKind(kind);
  const pinnedProfile = pbxCall.selectedProfile;
  const livePinnedProfile = pinnedProfile ? profiles.find(item => item.id === pinnedProfile.id) : undefined;
  const pbxProfile = pinnedProfile && livePinnedProfile && samePbxEndpoint(pinnedProfile, livePinnedProfile)
    ? livePinnedProfile : undefined;
  const pbxProfileStale = isPbxCall && !!pinnedProfile && !pbxProfile;
  const pbxDirection = kind === 'pbx-outgoing' ? 'outgoing' as const : 'incoming' as const;
  const pbxCallValid = isPbxCall && !!pbxProfile && !validatePbxCallTemplate(pbxDirection, pbxCall);

  const changeTemplateKind = (next: ScenarioKind) => {
    setKind(next);
    if (isPbxCallKind(next)) {
      setPbxCall(current => {
        if (current.selectedProfile) return current;
        const first = profiles[0];
        return { ...defaultPbxCallTemplate(first), extension: current.extension, targetNumber: current.targetNumber,
          authId: current.authId, password: current.password, duration: current.duration, customSeconds: current.customSeconds,
          measureRtp: current.measureRtp, warnRtp: current.warnRtp, repeatAudio: current.repeatAudio,
          recordAudio: current.recordAudio, audio: current.audio };
      });
    }
  };

  const selectPbxProfile = (profileId: string) => {
    const selected = profiles.find(item => item.id === profileId) ?? null;
    setPbxCall(current => ({ ...current, profileId: selected?.id ?? '', selectedProfile: selected, authId: '', password: '' }));
  };
  const isIvr = kind === 'ivr-handoff';
  const isLoad = kind === 'trunk-load';
  const isNoAnswer = kind === 'no-answer-failover';
  const isFailover = kind === 'busy-failover' || isNoAnswer;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (kind === 'empty') {
      onClose({ kind, name: trimmedName });
      return;
    }
    if (isPbxCallKind(kind)) {
      if (!pbxProfile || pbxProfileStale || validatePbxCallTemplate(pbxDirection, pbxCall)) return;
      onClose(buildPbxCallTemplateRequest(pbxDirection, trimmedName, pbxCall, pbxProfile));
      return;
    }
    onClose(readTemplateRequest(kind, trimmedName, event.currentTarget));
  };

  return (
    <form onSubmit={handleSubmit} autoComplete="off">
      <DialogDescription className="sr-only">{copy.description}</DialogDescription>
      <Field label={copy.fields.name}>
        <Input name="name" value={name} required onChange={(event) => setName(event.target.value)} />
      </Field>
      <Disclosure
        title={locale === 'ko' ? '템플릿 사용' : 'Use template'}
        className="mt-3"
        triggerClassName={buttonVariants({ variant: 'outline', size: 'sm', className: 'w-fit' })}
        contentClassName="mt-4 grid gap-4"
        open={kind !== 'empty'}
        onOpenChange={(open) => setKind(open ? 'local-dtmf' : 'empty')}
      >
        <Field label={copy.fields.kind}>
          <SelectField
            className={selectClassName}
            aria-label={copy.fields.kind}
            aria-describedby={helpId}
            value={kind}
            onValueChange={(value) => changeTemplateKind(value as ScenarioKind)}
          >
            {Object.entries(copy.kinds).map(([value, label]) => value !== 'empty' && (
              <SelectOption key={value} value={value}>{label}</SelectOption>
            ))}
          </SelectField>
        </Field>
        <p id={helpId} className="rounded-xl border bg-muted/70 px-3 py-2.5 text-[13px] leading-5 text-muted-foreground">
          {copy.help[kind]}
        </p>
        {isWebSocketTemplate(kind) && <WebSocketTemplateFields />}
        {isPbxCall && <PbxCallTemplateFields direction={pbxDirection} state={pbxCall} profile={pbxProfile}
          stale={pbxProfileStale} onSelectProfile={selectPbxProfile}
          onChange={patch => setPbxCall(current => ({ ...current, ...patch }))} />}
        {(kind === 'local-transfer' || kind === 'local-hold-resume') && (
          <Field label={copy.fields.audioPath}>
            <Input name="audioPath" pattern=".*\S.*" required />
          </Field>
        )}
        {kind === 'local-session-timer' && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={copy.fields.sessionExpires}>
                <Input name="sessionExpires" type="number" min={90} max={86400} defaultValue={90} required />
              </Field>
              <Field label={copy.fields.sessionMinSE}>
                <Input name="sessionMinSE" type="number" min={90} max={86400} defaultValue={90} required />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox name="skipSessionRefresh" />
              {copy.fields.skipSessionRefresh}
            </label>
          </>
        )}
        {(isIvr || isLoad || isFailover) && (
          <>
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
              <Field label={copy.fields.pbxHost}>
                <Input name="pbxHost" pattern=".*\S.*" required />
              </Field>
              <Field label={copy.fields.pbxPort}>
                <Input name="pbxPort" type="number" min={1} max={65535} value={port}
                  onChange={(event) => setPort(event.target.value)} required />
              </Field>
              <Field label={copy.fields.transport}>
                <SelectField className={selectClassName} name="transport" aria-label={copy.fields.transport} value={transport}
                  onValueChange={(next) => {
                    setPort(getPbxPort(port, next, transport));
                    setTransport(next);
                  }}>
                  {SIP_TRANSPORTS.map((mode) => <SelectOption key={mode} value={mode.toLowerCase()}>{mode}</SelectOption>)}
                </SelectField>
              </Field>
            </div>
            {isWebSocketTransport(transport) && (
              <div className="grid gap-1">
                <Field label={messages.pbxConnection.wsPathLabel}>
                  <Input name="wsPath" placeholder="/" maxLength={1024} autoComplete="off" spellCheck={false}
                    onChange={(event) => event.currentTarget.setCustomValidity(
                      isValidWebSocketPath(event.target.value) ? '' : messages.pbxConnection.wsPathInvalid
                    )} />
                </Field>
                <p className="text-xs text-muted-foreground">{messages.pbxConnection.wsPathHint}</p>
              </div>
            )}
            {isSecureSipTransport(transport.toUpperCase()) && (
              <fieldset className="grid gap-3 rounded-xl border border-border p-3">
                <legend className="px-1 text-xs font-semibold">{security.title}</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {PBX_PEM_PATH_FIELDS.map((field) => (
                    <Field key={field} label={pemLabels[field]}>
                      <Input name={field} autoComplete="off" spellCheck={false} required={field !== 'tlsCaFile'}
                        onChange={(event) => {
                          const issue = getPbxPemPathIssue(field, event.target.value);
                          event.currentTarget.setCustomValidity(issue ? security[issue] : '');
                        }} />
                    </Field>
                  ))}
                  <Field label={security.serverNameLabel}>
                    <Input name="tlsServerName" autoComplete="off" spellCheck={false} />
                  </Field>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox name="srtp" />{security.srtpLabel}
                </label>
              </fieldset>
            )}
            <div className={isIvr ? 'grid gap-3 sm:grid-cols-3' : 'grid gap-3 sm:grid-cols-2'}>
              <Field label={isIvr ? copy.fields.ivrTargetNumber : copy.fields.targetNumber}>
                <Input name="targetNumber" pattern=".*\S.*" required />
              </Field>
              <Field label={copy.fields.callerNumber}>
                <Input name="callerNumber" inputMode="numeric" pattern="[0-9]+" required />
              </Field>
              {isIvr && (
                <Field label={copy.fields.extension}>
                  <Input name="extension" inputMode="numeric" pattern="[0-9]+" required />
                </Field>
              )}
            </div>
          </>
        )}
        {isFailover && (
          <>
            <div className={isNoAnswer ? 'grid gap-3 sm:grid-cols-3' : 'grid gap-3 sm:grid-cols-2'}>
              <Field label={copy.fields.primaryExtension}>
                <Input name="primaryExtension" inputMode="numeric" pattern="[0-9]+" required />
              </Field>
              <Field label={copy.fields.backupExtension}>
                <Input name="extension" inputMode="numeric" pattern="[0-9]+" required />
              </Field>
              {isNoAnswer && (
                <Field label={copy.fields.ringSeconds}>
                  <Input name="ringSeconds" type="number" min={1} max={60} defaultValue={5} required />
                </Field>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={copy.fields.primaryAuthId}>
                <Input name="primaryAuthId" />
              </Field>
              <Field label={copy.fields.primaryAuthPassword}>
                <Input name="primaryAuthPassword" type="password" />
              </Field>
            </div>
          </>
        )}
        {(isIvr || kind === 'local-dtmf') && (
          <div className="grid gap-3 sm:grid-cols-2">
            {isIvr && (
              <Field label={copy.fields.digit}>
                <Input name="digit" maxLength={1} pattern="[0-9A-Da-d*#]" required />
              </Field>
            )}
            <Field label={copy.fields.dtmfMode}>
              <SelectField className={selectClassName} name="dtmfMode" aria-label={copy.fields.dtmfMode} defaultValue="rtp">
                {Object.entries(copy.dtmfModes).map(([value, label]) => (
                  <SelectOption key={value} value={value}>{label}</SelectOption>
                ))}
              </SelectField>
            </Field>
          </div>
        )}
        {(isIvr || isFailover) && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={isFailover ? copy.fields.backupAuthId : copy.fields.authId}>
              <Input name="authId" />
            </Field>
            <Field label={isFailover ? copy.fields.backupAuthPassword : copy.fields.authPassword}>
              <Input name="authPassword" type="password" />
            </Field>
          </div>
        )}
        {isLoad && (
          <div className="grid items-end gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-3">
            <Field label={copy.fields.cps}>
              <Input name="cps" type="number" min={1} defaultValue={2} required />
            </Field>
            <Field label={copy.fields.concurrency}>
              <Input name="concurrency" type="number" min={1} max={1000} defaultValue={2} required />
            </Field>
            <Field label={copy.fields.totalCalls}>
              <Input name="totalCalls" type="number" min={1} max={100000} defaultValue={10} required />
            </Field>
            <Field label={locale === 'ko' ? '통화 유지 시간(초)' : 'Call duration (seconds)'}>
              <Input name="callDurationSeconds" type="number" min={1} max={86400} defaultValue={1} required />
            </Field>
            <label className="flex h-9 items-center gap-2 text-sm sm:col-span-2">
              <Switch name="measureRtp" />
              {locale === 'ko' ? '수신 RTP 측정' : 'Measure inbound RTP'}
            </label>
            <Disclosure className="text-sm sm:col-span-3" triggerClassName="py-1 font-medium"
              title={locale === 'ko' ? '통화 중 음원 반복 송출 (선택)' : 'Loop audio during calls (optional)'}>
              <AudioSourcePicker data={{ label: '', command: 'PlayAudio', ...audio }} onUpdate={setAudio} />
            </Disclosure>
            <Input type="hidden" name="builtinAudio" value={audio.builtinAudio ?? ''} />
            <Input type="hidden" name="audioPath" value={audio.filePath ?? ''} />
          </div>
        )}
      </Disclosure>
      <ModalAction>
        <Button type="button" variant="outline" onClick={() => onClose(null)}>{copy.cancelLabel}</Button>
        <Button type="submit" disabled={!trimmedName || (isPbxCall && !pbxCallValid)}>{copy.confirmLabel}</Button>
      </ModalAction>
    </form>
  );
}

export function showCreateScenarioModal(copy: ScenarioCreateModalCopy) {
  return overlay.openAsync<CreateScenarioResult | null>(({ isOpen, close, unmount }) => {
    const finish = (result: CreateScenarioResult | null) => {
      close(result);
      unmount();
    };

    return (
      <Modal
        isOpen={isOpen}
        title={copy.title}
        className="scenario-glass max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md min-w-0 justify-start overflow-y-auto rounded-2xl has-[[data-slot=collapsible][data-state=open]]:max-w-2xl"
        onExit={() => finish(null)}
      >
        <CreateScenarioForm copy={copy} onClose={finish} />
      </Modal>
    );
  });
}
