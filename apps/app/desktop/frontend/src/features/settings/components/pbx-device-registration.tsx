import { overlay } from 'overlay-kit';
import { FileText, Network } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '@/components/modal/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n/provider';
import type { DeviceLog, DeviceRequest, DeviceStatus } from '../../../../bindings/teleflow/internal/adapters/sip/diago/models';
import { isDeviceActive, setDeviceRegistration, useDeviceRegistrations } from '../hooks/use-device-registrations';
import { describePbxCheck, toPbxProbeProfile } from '../pbx-probe';
import { useMonitorResult } from '../hooks/use-pbx-monitoring';
import { getPbxNatSettings } from '../pbx-profile';
import { isValidRegisterInterval } from '../pbx-settings-schema';
import type { PbxInstanceSettings } from '../store/app-settings-store';

const copy = {
  en: {
    enable: 'Device registration', deviceId: 'Device ID', interval: 'Registration expiry (s)',
    invalidId: "Use 1–128 letters, digits or these symbols: _ . ! ~ * ' ( ) + # -",
    authHint: 'Auth is optional. Without an auth ID, the device ID is used. Credentials are not saved.',
    register: 'Register', unregister: 'Unregister', logs: 'REGISTER SIP logs', logsEmpty: 'Waiting for REGISTER messages…',
    registering: 'Registering', registered: 'Registered', stopping: 'Unregistering', stopped: 'Unregistered', failed: 'Registration failed',
    lockHint: 'Unregister the device before changing PBX settings.',
    saveFirst: 'Save PBX settings before registering this device. Registration uses the saved endpoint.',
    invalid: 'Check the device ID, credentials and PBX settings.', active: 'A device is already registered on this PBX.',
    canceled: 'Registration canceled.', startFailed: 'Could not start registration. Check the settings and try again.',
    stopFailed: 'Could not unregister the device. Check the registration status on the PBX.',
    timeout: 'No REGISTER response. Check the PBX address and port.',
    rejected: 'The PBX refused registration. Check the device ID and credentials.',
    refresh: 'Registration refresh failed. Register the device again.',
  },
  ko: {
    enable: '장비 등록', deviceId: '장비 ID', interval: '등록 만료시간(초)',
    invalidId: "영문, 숫자 또는 다음 기호로 1~128자를 입력하세요: _ . ! ~ * ' ( ) + # -",
    authHint: '인증은 선택 사항입니다. 인증 ID를 비우면 장비 ID를 사용합니다. 인증 정보는 저장하지 않습니다.',
    register: '등록', unregister: '등록 해제', logs: 'REGISTER SIP 로그', logsEmpty: 'REGISTER 메시지를 기다리는 중입니다.',
    registering: '등록 중', registered: '등록 완료', stopping: '등록 해제 중', stopped: '등록 해제됨', failed: '등록 실패',
    lockHint: 'PBX 설정을 변경하려면 먼저 장비 등록을 해제하세요.',
    saveFirst: '장비를 등록하기 전에 PBX 설정을 저장하세요. 등록은 저장된 주소로 진행됩니다.',
    invalid: '장비 ID와 인증 정보, PBX 설정을 확인하세요.', active: '이 PBX에는 이미 등록된 장비가 있습니다.',
    canceled: '장비 등록을 취소했습니다.', startFailed: '장비 등록을 시작하지 못했습니다. 설정을 확인하고 다시 시도하세요.',
    stopFailed: '장비 등록을 해제하지 못했습니다. PBX에서 등록 상태를 확인하세요.',
    timeout: 'REGISTER 응답이 없습니다. PBX 주소와 포트를 확인하세요.',
    rejected: 'PBX가 등록을 거부했습니다. 장비 ID와 인증 정보를 확인하세요.',
    refresh: '등록을 갱신하지 못했습니다. 장비를 다시 등록하세요.',
  },
};

type DeviceTarget = Pick<DeviceRequest, 'profile' | 'natSipIp' | 'natSipPort'>;

type RegistrationFormProps = {
  target: DeviceTarget;
  initialId: string;
  initialInterval: string;
  disabled: boolean;
  pending: boolean;
  onRegister: (request: DeviceRequest) => void;
};

function RegistrationForm({ target, initialId, initialInterval, disabled, pending, onRegister }: RegistrationFormProps) {
  const { locale, messages: { pbxConnection } } = useI18n();
  const text = copy[locale];
  const [deviceId, setDeviceId] = useState(initialId);
  const [interval, setInterval] = useState(initialInterval);
  const [authId, setAuthId] = useState('');
  const [password, setPassword] = useState('');
  const validId = /^[A-Za-z0-9_.!~*'()+#-]{1,128}$/.test(deviceId.trim());
  const validInterval = isValidRegisterInterval(interval.trim());
  const missingPassword = !!authId.trim() && !password;
  const canSubmit = !disabled && !pending && validId && validInterval && !missingPassword;
  const issue = deviceId && !validId ? text.invalidId : !validInterval ? pbxConnection.intervalInvalid
    : missingPassword ? pbxConnection.passwordMissing : undefined;

  function submit() {
    if (canSubmit) onRegister({ ...target, deviceId: deviceId.trim(), interval: Number(interval), authId: authId.trim(), password });
  }

  return (
    <div className="@container grid gap-2" onKeyDown={event => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
        event.preventDefault();
        submit();
      }
    }}>
      <fieldset disabled={disabled} className="grid min-w-0 gap-2 text-xs font-medium @min-[16rem]:grid-cols-2">
        <label className="grid min-w-0 gap-1">{text.deviceId}
          <Input spellCheck={false} autoCapitalize="none" className="h-8 px-2 text-sm" aria-invalid={!!deviceId && !validId}
            value={deviceId} onChange={event => setDeviceId(event.target.value)} />
        </label>
        <label className="grid min-w-0 gap-1">{text.interval}
          <Input inputMode="numeric" className="h-8 px-2 text-sm tabular-nums" aria-invalid={!validInterval}
            value={interval} onChange={event => setInterval(event.target.value)} />
        </label>
        <label className="grid min-w-0 gap-1">{pbxConnection.authId}
          <Input autoComplete="off" spellCheck={false} autoCapitalize="none" className="h-8 px-2 text-sm"
            value={authId} onChange={event => setAuthId(event.target.value)} />
        </label>
        <label className="grid min-w-0 gap-1">{pbxConnection.password}
          <Input type="password" autoComplete="off" className="h-8 px-2 text-sm" aria-invalid={missingPassword}
            value={password} onChange={event => setPassword(event.target.value)} />
        </label>
      </fieldset>
      <p aria-live="polite" className={issue ? 'text-destructive' : 'text-muted-foreground'}>{issue ?? text.authHint}</p>
      <Button type="button" size="sm" disabled={!canSubmit} className="justify-self-end" onClick={submit}>
        {pending && <Spinner />}{text.register}
      </Button>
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

export function PbxStatuses({ profile, status, loading, unavailable, monitoringActive }: {
  profile: PbxInstanceSettings;
  status?: DeviceStatus;
  loading: boolean;
  unavailable: boolean;
  monitoringActive: boolean;
}) {
  const { locale, messages: { pbxConnection } } = useI18n();
  const text = copy[locale];
  const ko = locale === 'ko';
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

type DeviceRegistrationProps = {
  profile: PbxInstanceSettings;
  status?: DeviceStatus;
  pending: boolean;
  canRegister: boolean;
  draftDirty?: boolean;
};

type Problem = 'license' | 'invalid' | 'active' | 'canceled' | 'startFailed' | 'stopFailed';

export function PbxDeviceRegistration({ profile, status, pending, canRegister, draftDirty = false }: DeviceRegistrationProps) {
  const { locale, messages: { pbxConnection } } = useI18n();
  const text = copy[locale];
  const [problem, setProblem] = useState<Problem>();
  const active = isDeviceActive(status);
  const phase = status?.phase;
  const phaseKey = phase === 'registering' || phase === 'registered' || phase === 'stopping' || phase === 'stopped'
    ? phase : 'registering';
  const target = useMemo(() => {
    if (active) return;
    const { natSipIp, natSipPort } = getPbxNatSettings(profile);
    return {
      profile: toPbxProbeProfile(profile),
      ...(natSipIp && { natSipIp }),
      ...(natSipPort && { natSipPort }),
    };
  }, [profile, active]);

  async function update(request?: DeviceRequest) {
    setProblem(undefined);
    try {
      await setDeviceRegistration(profile.id, request);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
      if (reason.includes('TeleFlow Pro license')) setProblem('license');
      else if (reason === 'invalid' || reason === 'active' || reason === 'canceled') setProblem(reason);
      else setProblem(request ? 'startFailed' : 'stopFailed');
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

  const error = errorMessage();
  return (
    <section aria-label={text.enable} className="min-w-0 space-y-2.5 text-xs leading-5" aria-busy={pending}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Network aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <h2 className="mr-auto text-sm font-semibold">{text.enable}</h2>
        {active && status?.deviceId && <span className="font-mono text-[11px] text-muted-foreground">{status.deviceId}</span>}
        {active && <span role="status">{text[phaseKey]}</span>}
        {!!status?.logs.length && (
          <Button type="button" size="sm" variant="ghost" className="h-7 text-xs"
            onClick={() => void showRegistrationLogsModal(profile.id, text.logs, profile.name || profile.host, text.logsEmpty)}>
            <FileText aria-hidden="true" />{text.logs}
          </Button>
        )}
        {active && (
          <Button type="button" variant="outline" size="sm" className="h-7 text-xs" disabled={pending || phase === 'stopping'}
            onClick={() => void update()}>
            {(pending || phase === 'stopping') && <Spinner />}{text.unregister}
          </Button>
        )}
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {active && <p className="text-muted-foreground">{text.lockHint}</p>}
      {!active && draftDirty && <p role="status" className="text-muted-foreground">{text.saveFirst}</p>}
      {target && (
        <RegistrationForm key={JSON.stringify([target, profile.registerInterval])} target={target} initialInterval={profile.registerInterval}
          initialId={status?.deviceId ?? ''} disabled={!canRegister} pending={pending} onRegister={update} />
      )}
    </section>
  );
}
