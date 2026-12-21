import { overlay } from 'overlay-kit';
import { FileText, Info, Network } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Modal } from '@/components/modal/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n/provider';
import type { DeviceLog, DeviceStatus } from '../../../../bindings/teleflow/internal/adapters/sip/diago/models';
import { isDeviceActive, setDeviceRegistration, useDeviceRegistrations } from '../hooks/use-device-registrations';
import { describePbxCheck } from '../pbx-probe';
import { setPbxMonitorEnabled, useMonitorResult, usePbxMonitorEnabled } from '../hooks/use-pbx-monitoring';

import { isValidRegisterInterval } from '../pbx-settings-schema';
import type { PbxInstanceSettings } from '../store/app-settings-store';

const copy = {
  en: {
    enable: 'Device registration', account: 'Extension', interval: 'Registration expiry (s)',
    invalidAccount: "Use 1–128 letters, digits or these symbols: _ . ! ~ * ' ( ) + # -",
    registrationId: 'Registration ID',     password: 'Password', passwordRequired: 'Enter a password for a separate Registration ID.',
    logs: 'REGISTER SIP logs', logsEmpty: 'Waiting for REGISTER messages…',
    registering: 'Registering', registered: 'Registered', stopping: 'Unregistering', stopped: 'Unregistered', failed: 'Registration failed',
    lockHint: 'Unregister the device before changing PBX settings.',
    invalid: 'Check the SIP account, password and PBX settings.', active: 'An account is already registered on this PBX.',
    canceled: 'Registration canceled.',
    stopFailed: 'Could not unregister the account. Check the registration status on the PBX.',
    timeout: 'No REGISTER response. Check the PBX address and port.',
    rejected: 'The PBX refused registration. Check the SIP account and password.',
    refresh: 'Registration refresh failed. Register the account again.',
  },
  ko: {
    enable: 'REGISTER', account: '내선', interval: '등록 만료시간(초)',
    invalidAccount: "영문, 숫자 또는 다음 기호로 1~128자를 입력하세요: _ . ! ~ * ' ( ) + # -",
    registrationId: '등록 ID',     password: '비밀번호', passwordRequired: '별도 등록 ID를 사용하려면 비밀번호를 입력하세요.',
    logs: 'REGISTER SIP 로그', logsEmpty: 'REGISTER 메시지를 기다리는 중입니다.',
    registering: '등록 중', registered: '등록 완료', stopping: '등록 해제 중', stopped: '등록 해제됨', failed: '등록 실패',
    lockHint: 'PBX 설정을 변경하려면 먼저 등록을 해제하세요.',
    invalid: 'SIP 계정, 비밀번호, PBX 설정을 확인하세요.', active: '이 PBX에는 이미 등록된 계정이 있습니다.',
    canceled: '등록 요청을 취소했습니다.',
    stopFailed: '등록을 해제하지 못했습니다. PBX에서 등록 상태를 확인하세요.',
    timeout: 'REGISTER 응답이 없습니다. PBX 주소와 포트를 확인하세요.',
    rejected: 'PBX가 등록을 거부했습니다. SIP 계정과 비밀번호를 확인하세요.',
    refresh: '등록을 갱신하지 못했습니다. 다시 등록하세요.',
  },
};

export type PbxRegistrationDraft = {
  extension: string;
  registrationId: string;
  password: string;
  interval: string;
  valid: boolean;
};

type RegistrationSwitchProps = {
  id: string;
  checked: boolean;
  disabled: boolean;
  pending: boolean;
  onCheckedChange: (checked: boolean) => void;
  deviceId?: string;
  state?: string;
  children?: ReactNode;
};

function RegistrationSwitch({ id, checked, disabled, pending, onCheckedChange, deviceId, state, children }: RegistrationSwitchProps) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Network aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      <Label htmlFor={id} className="text-sm font-semibold">REGISTER</Label>
      {deviceId && <span className="font-mono text-[11px] text-muted-foreground">{deviceId}</span>}
      {state && <span role="status" className="text-xs text-muted-foreground">{state}</span>}
      <div className="ml-auto flex items-center gap-2">
        {children}
        {pending && <Spinner />}
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
      </div>
    </div>
  );
}

type RegistrationFormProps = {
  initialExtension: string;
  initialInterval: string;
  canRegister: boolean;
  pending: boolean;
  active: boolean;
  phase?: DeviceStatus['phase'];
  activeState?: string;
  switchId: string;
  extension?: string;
  activeInterval?: number;
  logsButton?: ReactNode;
  onDraftChange: (draft: PbxRegistrationDraft | undefined) => void;
  onUnregister: () => void;
};

function RegistrationForm({
  initialExtension,
  initialInterval,
  canRegister,
  pending,
  active,
  phase,
  activeState,
  switchId,
  extension: activeExtension,
  activeInterval,
  logsButton,
  onDraftChange,
  onUnregister,
}: RegistrationFormProps) {
  const { locale } = useI18n();
  const text = copy[locale];
  const [expanded, setExpanded] = useState(false);
  const [extension, setExtension] = useState(initialExtension);
  const [registrationId, setRegistrationId] = useState('');
  const [interval, setInterval] = useState(initialInterval);
  const [password, setPassword] = useState('');
  const open = expanded || active;

  function buildDraft(next: Partial<{ extension: string; registrationId: string; interval: string; password: string }> = {}): PbxRegistrationDraft {
    const currentExtension = next.extension ?? extension;
    const currentRegistrationId = next.registrationId ?? registrationId;
    const currentInterval = next.interval ?? interval;
    const currentPassword = next.password ?? password;
    const validExtension = /^[A-Za-z0-9_.!~*'()+#-]{1,128}$/.test(currentExtension.trim());
    const validInterval = isValidRegisterInterval(currentInterval.trim());
    const passwordRequired = Boolean(currentRegistrationId.trim() && !currentPassword);
    return {
      extension: currentExtension.trim(),
      registrationId: currentRegistrationId.trim(),
      password: currentPassword,
      interval: currentInterval,
      valid: validExtension && validInterval && !passwordRequired,
    };
  }

  function toggleRegistration(checked: boolean) {
    if (active) {
      if (!checked) {
        setExpanded(false);
        onDraftChange(undefined);
        onUnregister();
      }
      return;
    }
    setExpanded(checked);
    onDraftChange(checked ? buildDraft() : undefined);
  }

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <RegistrationSwitch id={switchId} checked={open} disabled={pending || active && phase === 'stopping'}
        pending={pending || active && phase === 'stopping'} deviceId={activeExtension} state={activeState}
        onCheckedChange={toggleRegistration}>
        {logsButton}
      </RegistrationSwitch>
      {open && (
        <div className="flex min-w-0 flex-col gap-2.5">
          <fieldset disabled={active || pending || !canRegister} className="grid min-w-0 grid-cols-1 gap-2 text-xs font-medium">
            <label className="grid min-w-0 gap-1">{text.account}
              <Input spellCheck={false} autoCapitalize="none" className="h-8 px-2 text-sm"
                aria-invalid={!!extension && !/^[A-Za-z0-9_.!~*'()+#-]{1,128}$/.test(extension.trim())}
                value={active ? activeExtension ?? extension : extension}
                onChange={event => {
                  const value = event.target.value;
                  setExtension(value);
                  if (expanded && !active) onDraftChange(buildDraft({ extension: value }));
                }} />
            </label>
            <label className="grid min-w-0 gap-1">{text.registrationId}
              <Input autoComplete="off" spellCheck={false} autoCapitalize="none" className="h-8 px-2 text-sm"
                value={registrationId}
                onChange={event => {
                  const value = event.target.value;
                  setRegistrationId(value);
                  if (expanded && !active) onDraftChange(buildDraft({ registrationId: value }));
                }} />
            </label>
            <label className="grid min-w-0 gap-1">{text.password}
              <Input type="password" autoComplete="off" className="h-8 px-2 text-sm"
                value={password}
                onChange={event => {
                  const value = event.target.value;
                  setPassword(value);
                  if (expanded && !active) onDraftChange(buildDraft({ password: value }));
                }} />
            </label>
            <label className="grid min-w-0 gap-1">{text.interval}
              <Input inputMode="numeric" className="h-8 px-2 text-sm tabular-nums"
                aria-invalid={!isValidRegisterInterval(interval.trim())}
                value={active && activeInterval !== undefined ? String(activeInterval) : interval}
                onChange={event => {
                  const value = event.target.value;
                  setInterval(value);
                  if (expanded && !active) onDraftChange(buildDraft({ interval: value }));
                }} />
            </label>
          </fieldset>
          {active && <p className="text-muted-foreground">{copy[locale].lockHint}</p>}
        </div>
      )}
    </div>
  );
}

function RegistrationMessages({ logs }: { logs: DeviceLog[] }) {
  return (
    <ol className="min-h-0 divide-y overflow-y-auto rounded-lg border bg-muted/40 font-mono text-xs">
      {logs.map((log, index) => (
        <li key={`${log.time}-${index}`} className="p-3">
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <span className="font-semibold text-foreground">{log.direction}</span>
            {log.code > 0 && <span>SIP {log.code}</span>}
            <time className="ml-auto wrap-anywhere" dateTime={log.time}>{log.time}</time>
          </div>
          <pre className="mt-2 select-text leading-5 wrap-anywhere whitespace-pre-wrap">{log.message}</pre>
        </li>
      ))}
    </ol>
  );
}

function RegistrationLogsModal({ isOpen, profileId, title, profileLabel, emptyLabel, onExit }: {
  isOpen: boolean;
  profileId: string;
  title: string;
  profileLabel: string;
  emptyLabel: string;
  onExit: () => void;
}) {
  const { registrations } = useDeviceRegistrations(true);
  const status = registrations.data?.[profileId];
  return (
    <Modal
      isOpen={isOpen}
      title={title}
      description={status?.deviceId ? `${profileLabel} · ${status.deviceId}` : profileLabel}
      onExit={onExit}
      className="flex max-h-[85dvh] w-[calc(100vw-2rem)] max-w-3xl flex-col gap-3 items-stretch justify-start overflow-y-auto rounded-xl p-4 pr-10"
    >
      {status?.logs.length
        ? <RegistrationMessages logs={status.logs} />
        : <p role="status" className="p-3 text-xs text-muted-foreground">{emptyLabel}</p>}
    </Modal>
  );
}

function showRegistrationLogsModal(profileId: string, title: string, profileLabel: string, emptyLabel: string) {
  return overlay.openAsync<void>(({ isOpen, close, unmount }) => {
    const finish = () => {
      close();
      unmount();
    };
    return (
      <RegistrationLogsModal isOpen={isOpen} profileId={profileId} title={title}
        profileLabel={profileLabel} emptyLabel={emptyLabel} onExit={finish} />
    );
  });
}

const lights = {
  idle: 'rounded-full border-2 border-muted-foreground/55',
  busy: 'rounded-full bg-amber-500 ring-4 ring-amber-500/15 motion-safe:animate-pulse',
  success: 'rounded-full bg-[var(--flow-success)] ring-4 ring-[var(--flow-success)]/15',
  failure: 'rotate-45 rounded-[2px] bg-destructive ring-[3px] ring-destructive/10',
};

function StatusLight({ label, state, tone, code, details }: {
  label: string;
  state: string;
  tone: keyof typeof lights;
  code?: number;
  details?: (string | undefined)[];
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div role="status" aria-label={label} tabIndex={0}
          className="min-w-0 cursor-help rounded-md px-3 py-2 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
          <div className="flex items-center gap-2.5">
            <span aria-hidden className={`size-2 shrink-0 ${lights[tone]}`} />
            <span className="font-mono text-[11px] font-semibold tracking-wide">{label}</span>
            <span className="sr-only">{state}</span>
          </div>
          {(!!code || details?.some(Boolean)) && (
            <div className="mt-1 flex flex-wrap gap-x-1.5 font-mono text-[11px] leading-4 text-muted-foreground">
              {!!code && <span className={tone === 'failure' ? 'text-destructive' : undefined}>SIP {code}</span>}
              {details?.filter(Boolean).map(item => <span key={item} className="truncate">{item}</span>)}
            </div>
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent>{label} · {state}{details?.some(Boolean) && ` · ${details.filter(Boolean).join(' · ')}`}</TooltipContent>
    </Tooltip>
  );
}

export function PbxStatuses({ profile, status, loading, unavailable, registrationActive }: {
  profile: PbxInstanceSettings;
  status?: DeviceStatus;
  loading: boolean;
  unavailable: boolean;
  registrationActive: boolean;
}) {
  const { locale, messages: { pbxConnection } } = useI18n();
  const text = copy[locale];
  const ko = locale === 'ko';
  const monitoringActive = usePbxMonitorEnabled(profile, registrationActive);
  const check = useMonitorResult(profile);
  const response = check?.status === 'responded' && 'code' in check ? check : undefined;
  const ok = response && response.code >= 200 && response.code < 300;
  const phase = status?.phase;
  const registration = unavailable ? (ko ? '확인 불가' : 'Unavailable')
    : loading ? (ko ? '확인 중' : 'Checking')
    : !status ? (ko ? '미등록' : 'Not registered')
    : phase === 'registered' || phase === 'registering' || phase === 'stopping' || phase === 'stopped' ? text[phase] : text.failed;
  const monitoring = !monitoringActive ? (ko ? '꺼짐' : 'Off')
    : !check ? (ko ? '확인 중' : 'Checking')
    : response ? (ok ? (ko ? '정상' : 'Healthy') : (ko ? '비정상 응답' : 'Non-2xx'))
    : describePbxCheck(pbxConnection, check).label;
  const registerTone = unavailable || phase === 'failed' ? 'failure'
    : loading || phase === 'registering' || phase === 'stopping' ? 'busy'
    : phase === 'registered' ? 'success' : 'idle';
  const monitorTone = !monitoringActive ? 'idle' : !check ? 'busy' : ok ? 'success' : 'failure';
  const expiry = status?.interval || Number(profile.registerInterval) || undefined;
  const registrationDetails = unavailable ? undefined : [status?.deviceId, expiry ? `${expiry} s` : undefined];
  const monitoringDetails = [response && `${response.elapsedMs} ms`];
  return (
    <TooltipProvider delayDuration={200}>
      <div className="grid grid-cols-2 divide-x rounded-lg border bg-muted/30 p-1">
        <StatusLight label="REGISTER" state={registration} tone={registerTone}
          code={unavailable ? undefined : status?.code} details={registrationDetails} />
        <StatusLight label={ko ? '모니터링' : 'MONITORING'} state={monitoring} tone={monitorTone}
          code={response?.code} details={monitoringDetails} />
      </div>
    </TooltipProvider>
  );
}

export function PbxMonitorSwitch({ profile, registrationActive, disabled }: {
  profile: PbxInstanceSettings;
  registrationActive: boolean;
  disabled: boolean;
}) {
  const { locale, messages: { pbxConnection } } = useI18n();
  const ko = locale === 'ko';
  const label = ko ? '모니터링' : 'MONITORING';
  const enabled = usePbxMonitorEnabled(profile, registrationActive);
  const check = useMonitorResult(profile);
  const response = check?.status === 'responded' && 'code' in check ? check : undefined;
  const healthy = Boolean(response && response.code >= 200 && response.code < 300);
  const monitorTone = !enabled ? 'idle' : !check ? 'busy' : healthy ? 'success' : 'failure';
  const state = !enabled ? (ko ? '꺼짐' : 'Off')
    : !check ? (ko ? '확인 중' : 'Checking')
    : response ? `${healthy ? (ko ? '정상' : 'Healthy') : (ko ? '비정상 응답' : 'Non-2xx')} · SIP ${response.code} · ${response.elapsedMs} ms`
    : describePbxCheck(pbxConnection, check).label;

  return (
    <section aria-label={label} className="min-w-0 rounded-lg border bg-muted/30 p-3">
      <div className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Label htmlFor={`pbx-monitor-${profile.id}`} className="font-mono text-[11px] font-semibold tracking-wide">
              {label}
            </Label>
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" aria-label={ko ? 'SIP OPTIONS 도움말' : 'SIP OPTIONS help'}
                    className="inline-flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                    <Info aria-hidden="true" className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {ko ? 'SIP OPTIONS로 PBX 연결 상태를 확인합니다.' : 'Checks PBX connectivity using SIP OPTIONS.'}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          <span role="status" aria-label={`${label}: ${state}`} aria-live="polite" data-tone={monitorTone}
            className={`mt-2 inline-block size-2 shrink-0 ${lights[monitorTone]}`} />
        </div>
        <Switch id={`pbx-monitor-${profile.id}`} checked={enabled} disabled={disabled}
          onCheckedChange={checked => setPbxMonitorEnabled(profile.id, checked)} />
      </div>
    </section>
  );
}

type DeviceRegistrationProps = {
  profile: PbxInstanceSettings;
  status?: DeviceStatus;
  pending: boolean;
  canRegister: boolean;
  onDraftChange: (draft: PbxRegistrationDraft | undefined) => void;
};

type Problem = 'license' | 'invalid' | 'active' | 'canceled' | 'stopFailed';

export function PbxDeviceRegistration({ profile, status, pending, canRegister, onDraftChange }: DeviceRegistrationProps) {
  const { locale, messages: { pbxConnection } } = useI18n();
  const text = copy[locale];
  const [problem, setProblem] = useState<Problem>();
  const active = isDeviceActive(status);
  const phase = status?.phase;
  const phaseKey = phase === 'registering' || phase === 'registered' || phase === 'stopping' || phase === 'stopped'
    ? phase : 'registering';
  const switchId = `pbx-register-${profile.id}`;

  async function unregister() {
    setProblem(undefined);
    try {
      await setDeviceRegistration(profile.id);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
      if (reason.includes('TeleFlow Pro license')) setProblem('license');
      else if (reason === 'invalid' || reason === 'active' || reason === 'canceled') setProblem(reason);
      else setProblem('stopFailed');
    }
  }

  function errorMessage() {
    if (problem === 'license') return `${pbxConnection.license} · ${pbxConnection.licenseHint}`;
    if (problem) return text[problem];
    const error = status?.error;
    if (error === 'dns' || error === 'tls' || error === 'network') return `${pbxConnection[error]} · ${pbxConnection[`${error}Hint`]}`;
    if (error === 'rejected' || error === 'refresh' || error === 'timeout') return text[error];
    if (error === 'unregister') return text.stopFailed;
  }

  const logsButton = status?.logs.length ? (
    <Button type="button" size="sm" variant="ghost" className="h-7 text-xs"
      onClick={() => void showRegistrationLogsModal(profile.id, text.logs, profile.name || profile.host, text.logsEmpty)}>
      <FileText aria-hidden="true" />{text.logs}
    </Button>
  ) : undefined;
  const error = errorMessage();
  return (
    <section aria-label={text.enable} className="min-w-0 space-y-2.5 rounded-lg border bg-muted/30 p-3 text-xs leading-5" aria-busy={pending}>
      <RegistrationForm initialExtension={status?.deviceId ?? ''} initialInterval={status?.interval ? String(status.interval) : profile.registerInterval}
        canRegister={canRegister} pending={pending} active={active} phase={phase}
        activeState={active ? text[phaseKey] : undefined} switchId={switchId}
        extension={status?.deviceId} activeInterval={status?.interval} logsButton={logsButton}
        onDraftChange={onDraftChange} onUnregister={() => { void unregister(); }} />
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </section>
  );
}

