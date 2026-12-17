import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useMutation } from '@tanstack/react-query';
import {
  Activity, AudioLines, ChartNoAxesCombined, ChevronRight, LoaderCircle, Network, Phone, Plus, Power, Radio, Server, Trash2,
} from 'lucide-react';
import { registrationTargets, isSingleRegistration, pbxPairLabel } from '@/features/settings/pbx-redundancy';
import { TerminalSettings, RegistrationTarget } from './terminal-settings';
import { terminalOptions, type TerminalOptions } from './terminal-options';
import { PbxMonitorPanel } from './pbx-monitor-panel';
import { PhoneRecordings } from './phone-recordings';
import { RegistrarPanel, RouteIndicator } from './registrar-panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { SelectField, SelectOption } from '@/components/ui/select';
import { ExecutionTimeline } from '@/features/execution/components/execution-timeline';
import { trafficKey } from '@/features/execution/lib/rtp-traffic';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { useAppSettingsStore, usePbxInstances, type PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { getPbxPort, getPbxProfileLabel, getPbxWebSocketPath } from '@/features/settings/pbx-profile';
import { useI18n } from '@/lib/i18n/provider';
import { StartPhone, StopPhone } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { lineRequest, phoneScenario, usePhone, type Account } from './phone-session';
import { DialPad, LineControls, phaseName } from './line-controls';
import { RegisterMonitor, useRegistrationHealth } from './register-monitor';
import { registrationMessages } from './registration-messages';
import { FailoverPanel } from './failover-panel';

const blank = (): Account => ({ dn: '', auth: '', password: '', record: false });

function RegistrationStatus({ id, open }: { id: string; open: () => void }) {
  const { locale } = useI18n();
  const row = useRegistrationHealth().find((item) => item.instanceId === id);
  const warning = row?.status === 'failed' || row?.status === 'expired';
  return (
    <Button type="button" variant="outline" className="w-full justify-between px-3 text-xs" onClick={open}>
      <Server aria-hidden />
      REGISTER
      <span className={`ml-auto truncate ${warning ? 'text-destructive' : row?.status === 'registered' ? 'text-[var(--flow-success-text)]' : 'text-muted-foreground'}`}>
        {row ? registrationMessages[locale][row.status] : registrationMessages[locale].unknown}
      </span>
      <ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />
    </Button>
  );
}

export function PhoneWorkspace({ failover = false }: { failover?: boolean } = {}) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const profiles = usePbxInstances();
  const catalogPhase = useAppSettingsStore(state => state.pbxCatalog?.phase);
  const loadingProfiles = catalogPhase === 'loading';
  const profileError = catalogPhase === 'error';
  const [id, setId] = useState('');
  const [additionalId, setAdditionalId] = useState('');
  const [options, setOptions] = useState<TerminalOptions>({});
  const probeFailures = usePhone(s => Object.values(s.probes).filter(history => history[0]?.status === 'failed').length);
  const pendingDial = useRef<string>();
  const takeDial = useCallback(() => {
    const target = pendingDial.current;
    pendingDial.current = undefined;
    return target;
  }, []);
  const [number, setNumber] = useState('');
  const [multiple, setMultiple] = useState(failover);
  const [accounts, setAccounts] = useState(() => [blank()]);
  const selected = usePhone((state) => state.selected);
  const [tab, setTab] = useState(failover ? 'failover' : 'sip');
  const [listenCue, setListenCue] = useState<{ id: string; seconds: number }>();
  const inspector = useRef<HTMLElement>(null);
  function openInspector(value: string, cue?: { id: string; seconds: number }) {
    setListenCue(cue);
    setTab(value);
    inspector.current?.focus({ preventScroll: true });
    inspector.current?.scrollIntoView?.({ block: 'nearest' });
  }
  const lines = usePhone((state) => state.lines);
  const registrars = usePhone((state) => state.registrars);
  const hasRoutes = Object.keys(registrars).length > 0;
  const hasTrace = useExecutionStore(
    (state) => state.sipMessages.length > 0 || state.registerMessages.length > 0 || state.callMessages.length > 0,
  );
  const current = usePhone((state) => state.profile);
  const list = Object.values(lines);
  const line = lines[selected] ?? list[0];
  const running = useExecutionStore((s) => s.status === 'running');
  const phoneTrace = useExecutionStore((s) => s.activeScenarioId === phoneScenario);
  const active = running && phoneTrace;
  const callId = line?.sipCallId;
  const opening = line?.phase === 'dialing' || line?.phase === 'incoming';
  useEffect(() => {
    if (active && line?.instanceId) setNumber('');
    if (active && !failover && (opening || callId)) {
      setListenCue(undefined);
      setTab('sip');
    }
  }, [active, failover, line?.instanceId, opening, callId]);
  const scenarioError = useExecutionStore((s) => s.scenarioError);
  const configured = useMemo(() => profiles.filter(p => p.host.trim()), [profiles]);
  const profile = id ? configured.find(p => p.id === id) : configured.length === 1 ? configured[0] : undefined;
  const pair = useMemo(() => profile && registrationTargets(profile, profiles, additionalId), [profile, profiles, additionalId]);
  const pairLabel = profile && pbxPairLabel(profile, pair?.settings);
  const destination = useMemo(() => JSON.stringify([profile, pair?.settings]), [profile, pair]);
  const [accountTarget, setAccountTarget] = useState(destination);
  if (accountTarget !== destination) {
    setAccountTarget(destination);
    setAccounts(previous => previous.map(account => ({ ...account, password: '', auth: '' })));
  }
  const grouped = !!additionalId || hasRoutes;
  useEffect(() => {
    if (tab === 'failover' && !failover && !grouped) setTab('sip');
  }, [grouped, tab, failover]);
  const extensions = new Set<string>();
  const issues = accounts.map((account) => {
    const dn = account.dn.trim();
    if (!dn) return 'empty';
    if (!/^\d+$/.test(dn)) return 'number';
    if (extensions.has(dn)) return 'duplicate';
    extensions.add(dn);
    if (account.auth.trim() && !account.password) return 'password';
  });
  const optionsValid = terminalOptions.safeParse(options).success;
  const valid = optionsValid && !profileError && !loadingProfiles && !!profile && !pair?.issue && !issues.some(Boolean);
  const [attempt, setAttempt] = useState<number>();
  const lastRegister = useExecutionStore(s => s.registerMessages.at(-1));
  const newRegistration = attempt != null && lastRegister?.sequence != null && lastRegister.sequence > attempt &&
    accounts.some(account => account.dn.trim() === lastRegister.instanceId);
  const session = useMutation({
    mutationFn: async (target: PbxInstanceSettings | null) => {
      if (active) await StopPhone();
      if (target) {
        const trace = useExecutionStore.getState();
        if (trace.status === 'failed') trace.actions.reset({ clearInspection: false });
        setAttempt(trace.registerMessages.at(-1)?.sequence ?? -1);
        if (!active && !failover) setTab('sip');
        await StartPhone(accounts.map((a) => lineRequest(target, a, profiles, options, additionalId)));
        usePhone.setState({ profile: target, options });
      }
    },
    onSuccess: (_, target) => {
      if (target) {
        usePhone.setState({ selected: accounts[0].dn.trim() });
        if (!active && !failover) setTab('sip');
      } else {
        setAccounts((previous) => previous.map((a) => ({ ...a, password: '' })));
        setAttempt(undefined);
        if (!failover) setTab('sip');
      }
    },
  });
  const update = (index: number, patch: Partial<Account>) =>
    setAccounts((previous) => previous.map((account, i) => (i === index ? { ...account, ...patch } : account)));
  const talking = list.some((l) => ['incoming', 'dialing', 'connected', 'held'].includes(l.phase));
  const canRegister = valid && !running && !session.isPending;
  const inspectPhone = phoneTrace || (!running && newRegistration && (session.isPending || session.isError));
  useEffect(() => {
    if (tab === 'register' && !inspectPhone) setTab('sip');
  }, [tab, inspectPhone]);
  function register(target?: string) {
    if (!profile || !canRegister) return;
    pendingDial.current = target;
    session.mutate(profile, { onError: () => { pendingDial.current = undefined; } });
  }
  const tabs = [
    ['sip', ko ? 'SIP 흐름도' : 'SIP flow', ChartNoAxesCombined],
    ['register', 'REGISTER', Server],
    ['monitor', ko ? '상태 감시' : 'Monitoring', Activity],
    ['failover', failover ? (ko ? '이중화 검증' : 'Failover') : (ko ? '등록 대상' : 'Registrars'), Radio],
    ['audio', ko ? '녹취 듣기' : 'Recordings', AudioLines],
  ] as const;
  return (
    <main className="operator-surface @container/phone flex h-full min-h-0 min-w-0 flex-col">
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-auto p-3 @max-[46rem]/phone:auto-rows-max @min-[46rem]/phone:grid-cols-[21rem_minmax(0,1fr)] @min-[46rem]/phone:grid-rows-1 @min-[46rem]/phone:overflow-hidden">
        <aside
          aria-label={ko ? '단말 및 통화 제어' : 'Lines and call controls'}
          className="operator-panel min-h-0 min-w-0 scroll-pb-12 space-y-2 overflow-auto p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h1 className="flex items-center gap-2 text-sm font-semibold">
              <Phone aria-hidden className="size-4 text-[var(--accent-text)]" />
              {failover ? (ko ? 'PBX 전환 검증' : 'PBX failover') : (ko ? '소프트폰' : 'Softphone')}
            </h1>
            {active ? <span className="truncate text-xs text-muted-foreground" title={current?.host}>{current?.name}</span>
              : <Button asChild size="xs" variant="ghost" className="text-muted-foreground">
                  <Link to="/settings/sip"><Network aria-hidden />{ko ? 'PBX 설정' : 'PBX settings'}</Link>
                </Button>}
          </div>
          {!active ? (
            <>
            <form
              className="space-y-2"
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                register();
              }}
            >
              <div className="grid min-w-0 gap-1 text-xs font-medium">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="phone-pbx">PBX</label>
                  {!failover && accounts.length === 1 && <Button type="button" variant="ghost" size="xs"
                    disabled={session.isPending} className="text-muted-foreground" onClick={() => setMultiple(!multiple)}>
                    {multiple ? (ko ? '단일 회선' : 'Single line') : (ko ? '다중 회선' : 'Multiple lines')}
                  </Button>}
                  {accounts.length > 1 && <span className="text-muted-foreground">{accounts.length} / 16</span>}
                </div>
                <SelectField id="phone-pbx" disabled={!configured.length || session.isPending}
                  value={profile?.id ?? ''} onValueChange={value => { setId(value); setAdditionalId(''); }}>
                  {!profile && <SelectOption value="" disabled>
                    {loadingProfiles ? (ko ? 'PBX 불러오는 중…' : 'Loading PBX profiles…')
                      : profileError ? (ko ? 'PBX 목록 불러오기 실패' : 'PBX profiles unavailable')
                      : configured.length ? (ko ? 'PBX 선택' : 'Select PBX') : (ko ? '저장된 PBX 없음' : 'No saved PBX')}
                  </SelectOption>}
                  {configured.map(p => <SelectOption key={p.id} value={p.id} title={`${p.host}:${getPbxPort(p.port, p.transport)}`}>
                    {getPbxProfileLabel(p)} · {p.transport}
                  </SelectOption>)}
                </SelectField>
              </div>
              {profile?.name && profile.host && !pairLabel && (
                <p className="break-all font-mono text-xs text-muted-foreground">
                  {profile.host}:{getPbxPort(profile.port, profile.transport)}{getPbxWebSocketPath(profile.wsPath, profile.transport)}
                </p>
              )}
              {profile && !failover && <RegistrationTarget profiles={configured} primary={profile} value={additionalId}
                onChange={setAdditionalId} disabled={session.isPending} />}
              {pair?.issue && (
                <p role="alert" className="text-xs text-destructive">
                  {messages.pbxConnection[pair.issue]}
                </p>
              )}
              {profile && pairLabel && (
                <div className="space-y-1 rounded-lg bg-muted p-2.5 text-xs leading-4">
                  <p className="break-all font-mono">{pairLabel}</p>
                </div>
              )}
              <fieldset className="min-w-0 space-y-3" disabled={!profile || session.isPending}>
                {accounts.map((account, i) => (
                  <fieldset
                    key={i}
                    aria-label={`${ko ? '단말' : 'Line'} ${i + 1}`}
                    className="min-w-0 space-y-2 border-t pt-2"
                  >
                    {multiple && <div className="flex items-center gap-2 text-sm font-semibold">
                      {ko ? '회선' : 'Line'} {i + 1}
                      {accounts.length > 1 && (
                        <Button
                          className="ml-auto"
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`${ko ? '단말 삭제' : 'Remove line'} ${i + 1}`}
                          onClick={() => setAccounts(accounts.filter((_, j) => j !== i))}
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </div>}
                    <div className="grid grid-cols-2 items-end gap-2">
                      <label className="grid min-w-0 gap-1 text-xs font-medium">
                        {ko ? '내선 번호 (DN)' : 'Extension (DN)'}
                        <Input
                          required
                          inputMode="numeric"
                          aria-label={`DN ${i + 1}`}
                          aria-invalid={issues[i] === 'number' || issues[i] === 'duplicate'}
                          placeholder={ko ? '숫자만 입력' : 'Digits only'}
                          value={account.dn}
                          onChange={(e) => update(i, { dn: e.target.value })}
                        />
                      </label>
                      <label className="grid min-w-0 gap-1 text-xs font-medium">
                        {ko ? '인증 ID' : 'Auth ID'}
                        <Input
                          aria-label={`Auth ID ${i + 1}`}
                          placeholder={ko ? '기본값: 내선 번호' : 'Defaults to DN'}
                          value={account.auth}
                          onChange={(e) => update(i, { auth: e.target.value })}
                        />
                      </label>
                    </div>
                    <label className="grid gap-1 text-xs font-medium">
                      {ko ? '비밀번호' : 'Password'}
                      <Input
                        type="password"
                        autoComplete="new-password"
                        aria-label={`${ko ? '비밀번호' : 'Password'} ${i + 1}`}
                        aria-invalid={issues[i] === 'password'}
                        placeholder={ko ? '인증이 필요한 경우 입력' : 'If authentication is required'}
                        value={account.password}
                        onChange={(e) => update(i, { password: e.target.value })}
                      />
                    </label>
                    {issues[i] && issues[i] !== 'empty' && (
                      <p role="alert" className="text-xs text-destructive">
                        {issues[i] === 'duplicate'
                          ? ko ? '이미 입력한 내선 번호입니다.' : 'This extension is already in the list.'
                          : issues[i] === 'number'
                            ? ko ? '내선 번호는 숫자만 입력하세요.' : 'Use digits only for the extension.'
                            : ko ? '인증 ID에 맞는 비밀번호를 입력하세요.' : 'Enter a password for the Auth ID.'}
                      </p>
                    )}
                    <label className="flex cursor-pointer items-center gap-2 py-1 text-xs">
                      <Checkbox checked={account.record} onCheckedChange={(record) => update(i, { record })} />
                      {ko ? '참여자 동의 후 통화 녹취' : 'Record with participant consent'}
                    </label>
                  </fieldset>
                ))}
                {multiple && <Button
                  type="button"
                  className="w-full"
                  variant="outline"
                  disabled={accounts.length >= 16}
                  onClick={() => setAccounts([...accounts, blank()])}
                >
                  <Plus />
                  {ko ? '회선 추가' : 'Add line'}
                </Button>}
              </fieldset>
              <TerminalSettings value={options} onChange={patch => setOptions(previous => ({ ...previous, ...patch }))}
                disabled={session.isPending} />
              {!optionsValid && <p role="alert" className="text-xs text-destructive">{messages.pbxConnection.invalidTerminalOptions}</p>}
              {session.isError && <p role="alert" className="text-xs text-destructive">
                {ko ? '등록 실패 · PBX 주소와 인증 정보, REGISTER 응답을 확인하세요.' : 'Registration failed. Check the PBX, credentials and REGISTER response.'}
              </p>}
              <div className="space-y-1.5">
                <Button
                  type="submit"
                  variant="outline"
                  className="w-full"
                  disabled={!canRegister}
                >
                  {session.isPending ? <LoaderCircle className="animate-spin" /> : <Power />}
                  {session.isPending ? (ko ? '등록 중…' : 'Registering…') : ko ? '등록' : 'Register'}
                </Button>
                {running && <p className="text-xs text-muted-foreground">
                  {ko ? '실행 중인 시나리오가 끝나면 등록할 수 있습니다.' : 'Wait for the current run to finish.'}
                </p>}
              </div>
            </form>
            {!multiple && <div className="border-t pt-2">
              <DialPad target={number} setTarget={setNumber} registerFirst busy={session.isPending}
                dial={canRegister ? register : undefined} />
            </div>}
            </>
          ) : (
            <>
              {list.length > 1 && (
                <div role="group" aria-label={ko ? '단말 선택' : 'Select line'} className="grid max-h-28 grid-cols-2 gap-1.5 overflow-auto p-1">
                  {list.map((item) => (
                    <Button
                      key={item.instanceId}
                      type="button"
                      variant="outline"
                      aria-pressed={item === line}
                      onClick={() => usePhone.setState({ selected: item.instanceId })}
                      className="min-w-0 justify-between gap-1 px-2 text-xs aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)]"
                    >
                      <span className="truncate font-mono font-semibold">{item.instanceId}</span>
                      <span className={item.phase === 'incoming' ? 'font-semibold text-[var(--flow-success-text)]' : item.phase === 'error' ? 'text-destructive' : ''}>
                        {phaseName(item.phase, ko)}
                      </span>
                    </Button>
                  ))}
                </div>
              )}
              {line ? (
                <>
                  {registrars[line.instanceId] ? (
                    <RouteIndicator line={registrars[line.instanceId]} open={() => openInspector('failover')} />
                  ) : (
                    <RegistrationStatus id={line.instanceId} open={() => openInspector('register')} />
                  )}
                  <LineControls
                    key={line.instanceId}
                    initialNumber={number}
                    takeDial={session.isSuccess && session.variables && accounts[0].dn.trim() === line.instanceId ? takeDial : undefined}
                    line={line}
                    index={list.indexOf(line)}
                    onListen={() => openInspector('audio', { id: trafficKey(line.instanceId, line.sipCallId), seconds: 0 })}
                  />
                  {line.phase === 'connected' && (
                    <p className="text-xs leading-5 text-muted-foreground">
                      {ko
                        ? '화면을 옮겨도 오디오는 자동으로 전환되지 않습니다.'
                        : 'Audio stays on its assigned call when you change views.'}
                    </p>
                  )}
                </>
              ) : (
                <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                  <LoaderCircle aria-hidden className="size-4 animate-spin" />
                  {ko ? '단말 상태를 기다리는 중…' : 'Waiting for line status…'}
                </p>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="w-full text-xs text-muted-foreground"
                disabled={session.isPending || talking}
                onClick={() => session.mutate(null)}
              >
                <Power />
                {list.length > 1 ? (ko ? '전체 등록 해제' : 'Unregister all') : ko ? '등록 해제' : 'Unregister'}
              </Button>
            </>
          )}
          {active && (session.isError || (scenarioError && selected)) && (
            <p role="alert" className="text-sm text-destructive">
              {ko
                ? '등록 상태와 인증 정보, SIP 응답을 확인하세요.'
                : 'Check registration, credentials and SIP responses.'}
            </p>
          )}
        </aside>
        <section
          ref={inspector}
          tabIndex={-1}
          aria-label={ko ? '통화 분석' : 'Call inspector'}
          className="operator-panel flex min-h-0 min-w-0 flex-col overflow-hidden focus-visible:outline-2 focus-visible:outline-ring @max-[46rem]/phone:h-[max(24rem,72dvh)]"
        >
          <div role="group" aria-label={ko ? '분석 화면' : 'Inspector views'} className="flex shrink-0 items-center gap-1 overflow-x-auto border-b p-1.5">
            {tabs.filter(([value]) => value !== 'failover' || failover || grouped).map(([value, title, Icon]) => (
              <Button
                key={value}
                variant="ghost"
                size="sm"
                className="text-xs text-muted-foreground aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-[var(--accent-text)]"
                aria-pressed={tab === value}
                disabled={value === 'register' && !inspectPhone}
                onClick={() => {
                  setListenCue(undefined);
                  setTab(value);
                }}
              >
                <Icon aria-hidden className="size-3.5" />
                {title}
                {value === 'monitor' && probeFailures > 0 && <span className="text-destructive">{probeFailures}</span>}
              </Button>
            ))}
          </div>
          {tab === 'sip' &&
            (inspectPhone && hasTrace ? (
              <ExecutionTimeline key={JSON.stringify([line?.instanceId, callId])} initialSelection={callId} />
            ) : (
              <div className="flex min-h-0 flex-1 overflow-auto">
                <div className="m-auto flex max-w-sm flex-col items-center gap-2.5 p-5 text-center">
                  <span className="grid size-10 place-items-center rounded-xl bg-muted text-[var(--accent-text)]">
                    <ChartNoAxesCombined aria-hidden className="size-5" />
                  </span>
                  <h2 className="operator-section-title">
                    {session.isPending ? (ko ? 'PBX 등록 중' : 'Registering')
                      : loadingProfiles ? (ko ? 'PBX 불러오는 중…' : 'Loading PBX profiles…')
                      : profileError ? (ko ? 'PBX 설정에서 목록을 다시 불러오세요' : 'Reload profiles in PBX settings')
                      : !configured.length ? (ko ? 'PBX를 먼저 추가하세요' : 'Add a PBX first')
                      : (ko ? 'SIP 메시지 대기 중' : 'Waiting for SIP messages')}
                  </h2>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {ko ? '등록과 통화 메시지가 도착하는 순서대로 표시됩니다.' : 'Registration and call messages appear here as they arrive.'}
                  </p>
                  {!configured.length && !profileError && !loadingProfiles && <Button asChild size="sm" variant="outline">
                    <Link to="/settings/sip"><Plus />{ko ? 'PBX 추가' : 'Add PBX'}</Link>
                  </Button>}
                </div>
              </div>
            ))}
          {tab === 'register' && inspectPhone && <RegisterMonitor />}
          {tab === 'monitor' && <div className="min-h-0 flex-1 overflow-auto"><PbxMonitorPanel /></div>}
          {tab === 'audio' && <PhoneRecordings preferred={line?.instanceId} cue={listenCue} />}
          {(failover || grouped) && <div hidden={tab !== 'failover'} className="min-h-0 flex-1 overflow-auto">
            {hasRoutes ? (
              tab === 'failover' && <RegistrarPanel />
            ) : grouped ? (
              <p className="p-5 text-sm text-muted-foreground">
                {ko
                  ? '등록하면 서버별 상태를 확인하고 발신할 서버를 선택할 수 있습니다.'
                  : 'Register to view both servers and select one for outgoing calls.'}
              </p>
            ) : (
              <FailoverPanel
                profiles={profiles.filter((item) => isSingleRegistration(item.registrationPolicy))}
                primary={profile}
                active={active ? current : undefined}
                canSwitch={
                  valid &&
                  !session.isPending &&
                  !talking &&
                  (!running || active) &&
                  (!active ||
                    (list.length === accounts.length &&
                      list.every((l) => accounts.some((a) => a.dn.trim() === l.instanceId))))
                }
                onSwitch={(target) => session.mutate(target)}
              />
            )}
          </div>}
        </section>
      </div>
    </main>
  );
}
