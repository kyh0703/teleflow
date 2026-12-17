import { useEffect, useId, useState } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Play, RotateCcw, SlidersHorizontal, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { lineRequest } from '@/features/phone/phone-session';
import { getPbxPort, getPbxProfileLabel, getPbxWebSocketPath } from '@/features/settings/pbx-profile';
import { pbxPairLabel, resolveRedundancy } from '@/features/settings/pbx-redundancy';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { GetSoakStatus, StartSoak, StopSoak } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { isActive, SoakPreview, SoakResult } from './soak-result';

type SoakPanelProps = {
  preset?: 'call' | 'registration' | 'loopback';
  embedded?: boolean;
};

const statusQuery = queryOptions({
  queryKey: ['soak', 'status'] as const,
  queryFn: async () => GetSoakStatus(),
  refetchInterval: (query) => isActive(query.state.data) ? 1000 : false,
  refetchIntervalInBackground: true,
});

export function useSoakActive(): boolean {
  return useQuery({ ...statusQuery, refetchOnMount: 'always', select: isActive }).data ?? false;
}

const selectStyle = 'bg-card px-2.5 text-[13px] font-normal shadow-none disabled:opacity-60';
const field = 'grid min-w-0 gap-1 text-xs font-medium';
const hint = 'text-xs leading-4.5 text-muted-foreground';
const noFaults = { delay: '0', jitter: '0', loss: '0' };
const faultFields = [
  ['delay', 'Delay (ms)', '지연 (ms)', 1000],
  ['jitter', 'Jitter (ms)', '지터 (ms)', 500],
  ['loss', 'Loss (%)', '손실 (%)', 100],
] as const;

export function SoakPanel({ preset = 'registration', embedded = false }: SoakPanelProps = {}) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const client = useQueryClient();
  const workspace = useQuery(workspaceQuery);
  const current = workspace.data?.workspaces.find((item) => item.id === workspace.data.activeId);
  const running = useExecutionStore((state) => state.status === 'running');
  const profiles = usePbxInstances();
  const [profileId, setProfileId] = useState('');
  const profile = profileId ? profiles.find((p) => p.id === profileId) : profiles[0];
  const [mode, setMode] = useState<string>(preset);
  const [extension, setExtension] = useState('');
  const [target, setTarget] = useState('');
  const [auth, setAuth] = useState('');
  const [password, setPassword] = useState('');
  const [duration, setDuration] = useState('86400');
  const [custom, setCustom] = useState('10');
  const [faults, setFaults] = useState(noFaults);
  const validationId = useId();
  const local = mode === 'loopback';
  const call = mode === 'call';
  const seconds = Number(duration === 'custom' ? custom : duration);

  useEffect(() => {
    setMode(preset);
    setPassword('');
  }, [preset]);

  const refresh = () => client.invalidateQueries({ queryKey: statusQuery.queryKey });
  const launch = useMutation({
    mutationFn: async () => {
      if (local) {
        return StartSoak({ mode, durationSeconds: seconds, delayMs: Number(faults.delay), jitterMs: Number(faults.jitter), lossPercent: Number(faults.loss) });
      }
      if (!profile) throw new Error(ko ? '시험용 PBX를 선택하세요.' : 'Select a test PBX.');
      const phone = lineRequest(profile, { dn: extension, auth, password, record: false }, profiles);
      if (call) phone.targetNumber = target.trim();
      return StartSoak({ mode, durationSeconds: seconds, phone, delayMs: 0, jitterMs: 0, lossPercent: 0 });
    },
    onSuccess: (status) => client.setQueryData(statusQuery.queryKey, status),
    onSettled: () => { setPassword(''); return refresh(); },
  });
  const stop = useMutation({ mutationFn: async (id: string) => StopSoak(id), onSettled: refresh });
  const status = useQuery({ ...statusQuery, refetchInterval: launch.isPending ? 1000 : statusQuery.refetchInterval });
  const active = isActive(status.data);
  const busy = active || running || launch.isPending || stop.isPending;
  const controlsDisabled = busy || current?.production;
  const blocked = current?.production !== false || workspace.isError || !status.data || status.isError;
  const error = status.error ?? stop.error ?? (active ? null : workspace.error ?? launch.error);

  const pair = !active && !local && profile ? resolveRedundancy(profile, profiles) : undefined;
  const paired = profile && pair && pbxPairLabel(profile, pair.settings);
  const destination = JSON.stringify([profile, pair?.settings]);
  const [previousDestination, setPreviousDestination] = useState(destination);
  if (destination !== previousDestination) {
    setPreviousDestination(destination);
    setPassword('');
    setAuth('');
  }
  const validDuration = Number.isInteger(seconds) && seconds > 0 && seconds <= 259200;
  const invalidFault = local && faultFields.find(([name, , , max]) => !/^\d+$/.test(faults[name]) || Number(faults[name]) > max);
  const validExtension = /^\d+$/.test(extension.trim());
  const validTarget = /^[0-9A-Za-z*#+._-]+$/.test(target.trim());
  const missingPassword = !!auth.trim() && !password;
  const valid = validDuration && (local ? !invalidFault :
    !!profile?.host && !pair?.issue && validExtension && !missingPassword && (!call || validTarget));
  const endpoint = !active && !local && profile?.host ? redactSip(paired ||
    `${profile.transport} · ${profile.host.trim()}:${getPbxPort(profile.port, profile.transport)}${getPbxWebSocketPath(profile.wsPath, profile.transport) ?? ''}`) : '';
  const invalidField = !validDuration ? 'duration' : local ? invalidFault ? 'faults' : null
    : extension && !validExtension ? 'extension' : call && target && !validTarget ? 'target' : missingPassword ? 'password' : null;
  const fieldErrors = {
    duration: ko ? '1~259200 사이의 정수로 유지 시간을 입력하세요.' : 'Enter a whole number of seconds from 1 to 259,200.',
    faults: ko ? '각 항목에 허용 범위 안의 정수를 입력하세요.' : 'Use whole numbers within the limits shown.',
    extension: ko ? '내선 번호에는 숫자만 입력하세요.' : 'Use digits only for the extension.',
    target: ko ? '수신 번호에는 영문, 숫자, * # + . _ - 만 사용할 수 있습니다.' : 'Use letters, digits or * # + . _ - for the destination.',
    password: ko ? '인증 ID를 입력했다면 비밀번호도 입력하세요.' : 'Enter a password when using an auth ID.',
  };
  const Container = embedded ? 'div' : 'main';
  return (
    <Container className={cn('@container/soak flex h-full min-h-0 min-w-0 flex-col text-[13px] tabular-nums', embedded ? 'flex-1' : 'operator-surface')}>
      {!embedded && <header className="operator-bar flex shrink-0 flex-wrap items-center gap-2 px-4 py-2.5 @min-[45rem]/soak:px-5">
        <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <Timer aria-hidden className="size-4 text-[var(--accent-text)]" />{ko ? '장시간 안정성 시험' : 'Soak tests'}
        </h1>
        {current && <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground" title={current.name}>{current.name}</span>}
      </header>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn('mx-auto grid w-full max-w-[1240px] grid-cols-1 items-start gap-3 p-3',
          !embedded && '@min-[45rem]/soak:p-5',
          !active && status.data && '@min-[44rem]/soak:grid-cols-[minmax(20rem,40%)_minmax(0,1fr)]')}>
          {!active && current?.production && <p role="alert" className="col-span-full flex items-start gap-2 rounded-lg border border-destructive/25 bg-[var(--flow-failure-bg)] px-4 py-2.5 text-destructive">
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {ko ? '운영 워크스페이스에서는 장시간 시험과 장애 재현을 실행할 수 없습니다.' : 'Soak and fault tests are disabled in production workspaces.'}
          </p>}
          {error && <div role="alert" className="col-span-full flex flex-wrap items-center gap-2 rounded-lg border border-destructive/25 bg-[var(--flow-failure-bg)] px-4 py-2.5 text-destructive">
            <span className="min-w-0 [overflow-wrap:anywhere]">{redactSip(String(error))}</span>
            {(status.isError || (!active && workspace.isError)) && <Button type="button" size="sm" variant="outline" onClick={() => status.isError ? void status.refetch() : void workspace.refetch()}>{ko ? '다시 조회' : 'Retry'}</Button>}
          </div>}
          {status.isPending && <p role="status" className="operator-panel flex items-center gap-2 p-4 text-muted-foreground">
            <Spinner />{ko ? '상태 확인 중…' : 'Checking status…'}
          </p>}
          {status.data && !active && <form className={cn('operator-panel overflow-hidden bg-card/90', status.data.state !== 'idle' && '@max-[44rem]/soak:order-last')} autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              if (busy || blocked || !valid) return;
              stop.reset();
              launch.mutate();
            }}>
            <div className="operator-bar flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
              <h2 className="operator-section-title flex items-center gap-2">
                <SlidersHorizontal aria-hidden className="size-4 text-muted-foreground" />
                {ko ? '시험 설정' : 'Test setup'}
              </h2>
              <SelectField data-testid="soak-mode" aria-label={ko ? '시험 유형' : 'Test type'} className={cn(selectStyle, 'w-auto max-w-full')}
                value={mode} disabled={controlsDisabled} onValueChange={value => { setMode(value); setPassword(''); }}>
                <SelectOption value="registration">{ko ? 'PBX 등록 유지' : 'PBX registration'}</SelectOption>
                <SelectOption value="call">{ko ? 'PBX 통화 유지' : 'PBX call'}</SelectOption>
                <SelectOption value="loopback">{ko ? '로컬 RTP 장애 재현' : 'Loopback RTP faults'}</SelectOption>
              </SelectField>
            </div>
            <fieldset className="min-w-0 space-y-3 p-3.5 [&_input]:px-2.5 [&_input]:text-[13px] [&_input]:font-normal [&_input]:shadow-none" disabled={controlsDisabled}>
              <p className={hint}>{local
                ? ko ? '127.0.0.1의 100 → 200 RTP에만 적용합니다. 시스템 네트워크는 변경하지 않습니다.' : 'Only RTP from 100 to 200 on 127.0.0.1 is affected. No system network changes.'
                : call
                  ? ko ? '한 통만 발신해 시험 음성을 반복합니다. 먼저 끊기면 실패로 기록하고 다시 걸지 않습니다.' : 'Loops test audio on one call. An early hangup fails the test without redialing.'
                  : ko ? '통화 없이 등록을 갱신하고 시험이 끝나면 등록을 해제합니다.' : 'Renews registration without a call, then unregisters.'}</p>
              {local ? (
                <div className="space-y-2.5 border-y py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[13px] font-semibold">{ko ? 'RTP 장애 조건' : 'RTP impairments'}</h3>
                    <Button type="button" variant="ghost" size="xs" onClick={() => setFaults(noFaults)}
                      disabled={faultFields.every(([name]) => faults[name] === '0')}>
                      <RotateCcw aria-hidden />{ko ? '장애 조건 초기화' : 'Clear impairments'}
                    </Button>
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(5.5rem,100%),1fr))] gap-2">
                    {faultFields.map(([name, en, kr, max]) => (
                      <label className={field} key={name}>{ko ? kr : en}
                        <Input data-testid={`soak-${name}`} type="number" required min={0} max={max} value={faults[name]}
                          aria-invalid={!!invalidFault && invalidFault[0] === name} aria-describedby={invalidField === 'faults' ? validationId : undefined}
                          onChange={(e) => setFaults({ ...faults, [name]: e.target.value })} />
                        <span className={hint}>0–{max}</span>
                      </label>
                    ))}
                  </div>
                  {!invalidFault && <p className="flex flex-wrap justify-between gap-1 rounded-md bg-muted px-2.5 py-2 text-xs">
                    {ko ? '추가 지연 범위' : 'Added delay range'}
                    <strong className="font-mono font-semibold">{Number(faults.delay)}–{Number(faults.delay) + Number(faults.jitter)} ms</strong>
                  </p>}
                  <p className={hint}>{ko ? '기본 지연에 0부터 설정한 지터까지 더합니다. 같은 설정이면 같은 순서로 재현합니다.' : 'Adds 0 to the selected jitter on top of the delay. The same settings repeat the same pattern.'}</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label className={field}>PBX
                      <SelectField className={selectStyle} required value={profile?.id ?? ''} disabled={controlsDisabled}
                        onValueChange={value => { setProfileId(value); setPassword(''); }}>
                        {!profile && <SelectOption value="">{ko ? 'PBX 선택' : 'Select PBX'}</SelectOption>}
                        {profiles.map((p) => <SelectOption key={p.id} value={p.id}>{redactSip(getPbxProfileLabel(p))} · {p.transport}</SelectOption>)}
                      </SelectField>
                    </label>
                    {profile?.host ? <p className={`${hint} [overflow-wrap:anywhere]`}>{endpoint} · REGISTER {profile.registerInterval} s</p>
                      : <p className={hint}>{ko ? 'PBX 설정에서 시험용 서버를 먼저 추가하세요.' : 'Add a test server in PBX settings first.'}</p>}
                    {pair?.issue && <p role="alert" className="text-xs text-destructive">{messages.pbxConnection[pair.issue]}</p>}
                    {paired && <p className={hint}>{ko ? '같은 내선과 인증 정보를 두 PBX에 사용합니다.' : 'Both PBXs use the same extension and credentials.'}</p>}
                  </div>
                  <div className="grid grid-cols-2 gap-x-2.5 gap-y-3">
                    <label className={call ? field : `${field} col-span-2`}>{ko ? '내선 번호' : 'Extension'}
                      <Input name="extension" inputMode="numeric" required value={extension}
                        aria-invalid={!!extension && !validExtension} aria-describedby={invalidField === 'extension' ? validationId : undefined}
                        onChange={(e) => setExtension(e.target.value)} />
                    </label>
                    {call && <label className={field}>{ko ? '수신 번호' : 'Destination'}
                      <Input name="target" required value={target} aria-invalid={!!target && !validTarget}
                        aria-describedby={invalidField === 'target' ? validationId : undefined} onChange={(e) => setTarget(e.target.value)} />
                    </label>}
                    <label className={field}>{ko ? '인증 ID' : 'Auth ID'}
                      <Input name="auth" value={auth} placeholder={ko ? '기본값: 내선' : 'Defaults to DN'} onChange={(e) => setAuth(e.target.value)} />
                    </label>
                    <label className={field}>{ko ? '비밀번호' : 'Password'}
                      <Input name="password" type="password" autoComplete="new-password" required={!!auth.trim()} value={password}
                        aria-invalid={missingPassword} aria-describedby={invalidField === 'password' ? validationId : undefined}
                        onChange={(e) => setPassword(e.target.value)} />
                    </label>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-end gap-2.5">
                <label className={`${field} flex-[1_1_8rem]`}>{ko ? '유지 시간' : 'Duration'}
                  <SelectField className={selectStyle} data-testid="soak-duration" value={duration} disabled={controlsDisabled} onValueChange={setDuration}>
                    <SelectOption value="86400">{ko ? '24시간' : '24 hours'}</SelectOption>
                    <SelectOption value="259200">{ko ? '72시간' : '72 hours'}</SelectOption>
                    <SelectOption value="custom">{ko ? '초 단위로 지정' : 'Custom seconds'}</SelectOption>
                  </SelectField>
                </label>
                {duration === 'custom' && <label className={`${field} flex-[1_1_8rem]`}>{ko ? '초 (1–259200)' : 'Seconds (1–259200)'}
                  <Input type="number" data-testid="soak-seconds" required min={1} max={259200} value={custom}
                    aria-invalid={!validDuration} aria-describedby={!validDuration ? validationId : undefined} onChange={(e) => setCustom(e.target.value)} />
                </label>}
              </div>
              {invalidField && <p id={validationId} role="status" className="text-xs text-destructive">{fieldErrors[invalidField]}</p>}
              {!local && !busy && !blocked && !valid && !invalidField && profile?.host && !pair?.issue && (
                <p className={hint}>{call
                  ? ko ? '내선 번호와 수신 번호를 입력하세요.' : 'Enter the extension and destination to start.'
                  : ko ? '등록할 내선 번호를 입력하세요.' : 'Enter the extension to register.'}</p>
              )}
              <Button className="w-full" data-testid="soak-start" type="submit" disabled={!valid || busy || blocked}>
                {launch.isPending ? <Spinner /> : <Play aria-hidden />}
                {launch.isPending ? ko ? '시험 시작 중…' : 'Starting…' : ko ? '시험 시작' : 'Start test'}
              </Button>
              {running && !launch.isPending && <p className={hint}>{ko ? '진행 중인 실행을 먼저 종료하세요.' : 'End the current run before starting another test.'}</p>}
            </fieldset>
          </form>}
          {status.data?.state === 'idle' ? (
            <SoakPreview
              durationSeconds={validDuration ? seconds : null}
              endpoint={local ? '127.0.0.1' : endpoint}
              route={local ? 'RTP · 100 → 200' : call ? `${validExtension ? extension.trim() : '—'} → ${validTarget ? target.trim() : '—'}` : `REGISTER · ${validExtension ? extension.trim() : '—'}`}
              mode={mode}
            />
          ) : status.data && (
            <SoakResult status={status.data} stopping={stop.isPending} onStop={(id) => stop.mutate(id)} />
          )}
        </div>
      </div>
    </Container>
  );
}
