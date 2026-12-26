import { useEffect, useMemo, useState } from 'react';
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { Node } from '@xyflow/react';
import {
  BadgeCheck,
  BookOpen,
  Check,
  CircleAlert,
  Clock3,
  Gauge,
  PhoneCall,
  Play,
  RadioTower,
  AudioLines,
  Save,
  Server,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { ConfigurationLibrary, useConfigurations } from './configuration-library';
import { packQuick, type Configuration, type FlowSetup } from './configurations';
import { DeskPreflight } from './preflight';
import { Input } from '@/components/ui/input';
import { formatRegisterProfileError, useRegisterProfiles } from '@/features/register-profiles/api';
import { ProfileChip } from '@/features/register-profiles/components/profile-chip';
import { DESK_SCENARIO_ID } from '@/features/register-profiles/overlay-store';
import { RouteSummary } from '@/features/scenario/components/scenario-inspector';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { getPbxPort } from '@/features/settings/pbx-profile';
import { isSingleRegistration } from '@/features/settings/pbx-redundancy';
import { SoakPanel, useSoakActive } from '@/features/soak/soak-panel';
import { PhoneWorkspace } from '@/features/phone/phone-workspace';
import { useExecutionActiveScenarioId, useExecutionStatus, useExecutionStore } from '@/features/execution/store/execution-store';
import { ScenarioMonitor } from '@/features/execution/components/scenario-monitor';
import { useBuiltInChecks } from '@/features/execution/hooks/use-built-in-checks';
import { testWorkKey, useTestSchedule } from '@/features/execution/hooks/use-test-schedule';
import { useScenarioApi } from '@/features/scenario/hooks/use-scenario-api';
import { prepareScenario } from '@/features/scenario/builder/lib/prepare-scenario';
import { defaultCallExpectations } from '@/features/scenario/builder/lib/call-expectations';
import {
  getPoolRole, isPhoneNodeType, isPhonePoolNodeType, isPoolNodeType, isRoleTemplate, isStartSourceNodeType, isWebSocketServer,
  type StartPoolNodeData,
} from '@/features/scenario/builder/types/scenario';
import { StoredTemplateSetup, TemplateSetup } from './template-setup';
import { isolateRole, RoleReview } from './pool-roles';
import { PoolPerformanceFields } from '@/features/scenario/builder/components/properties/pool-performance-fields';
import { describeScenario } from '@/features/scenario/components/scenario-outline';
import { poolPerformanceIssue } from '@/features/scenario/builder/lib/pool-load-plan';
import { DeskSetup } from './desk-setup';
import { LiveDesk } from './live-desk';
import { SuiteMonitor } from '@/features/scenario/components/suite-monitor';
import { useSuiteRunStore } from '@/features/scenario/store/suite-run-store';
import { groupError, groupSize } from './group-input';
import { compose, defaults, usesPeer, setupIssue, recordingTarget, withRecording, type Setup } from './plan';
import { launch, useDeskSession, type RunSpec } from './session';

const presets = [
  ['basic', PhoneCall, '기본 통화', 'Single call', '1 : 1', '1 : 1'],
  ['register', BadgeCheck, '단말 등록', 'Registration', 'REGISTER', 'REGISTER'],
  ['load', Users, '동시 통화', 'Concurrent calls', '고정 부하', 'Fixed load'],
  ['stress', TrendingUp, '한계 부하', 'Stress test', '단계별 증가', 'Ramp up'],
  ['soak', Clock3, '장시간 안정성', 'Soak test', '최대 72시간', 'Up to 72h'],
  ['dr', RadioTower, 'DR 전환', 'Failover', '주 · 보조 PBX', 'Primary · Backup'],
] as const;
type Mode = (typeof presets)[number][0] | 'saved';
const frame = 'mx-auto w-full max-w-[1360px] px-4 @min-[60rem]/desk:px-7';
const registers = ({ type, data }: Node) =>
  (isPhoneNodeType(type) || isPhonePoolNodeType(type)) && data.register !== false && !isWebSocketServer(data) &&
  !data.loopbackPeerId;

export function TestDesk({ initialScenarioId = '' }: { initialScenarioId?: string }) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const profiles = usePbxInstances();
  const profileKey = useMemo(() => JSON.stringify(profiles.map(p => [p.id, p.host, p.transport, p.port, p.wsPath, p.registrationPolicy])), [profiles]);
  const workspace = useQuery(workspaceQuery);
  const current = workspace.data?.workspaces.find((w) => w.id === workspace.data.activeId);
  const { run, error } = useDeskSession();
  const running = useExecutionStatus() === 'running';
  const activeExecutionId = useExecutionActiveScenarioId();
  const [externalRunId, setExternalRunId] = useState('');
  useEffect(() => {
    if (activeExecutionId && !/^(?:desk|soak|operator-phone)/.test(activeExecutionId)) setExternalRunId(activeExecutionId);
  }, [activeExecutionId]);
  const busy = useIsMutating({ mutationKey: testWorkKey }) > 0;
  const scheduled = useTestSchedule((s) => !!s.active);
  const activeSoak = useSoakActive();
  const [mode, setMode] = useState<Mode>('saved');
  const [search, setSearch] = useState('');
  const hasProfiles = !!useRegisterProfiles().data?.length;
  const [registerChoice, setRegisterChoice] = useState<boolean>();
  const registerAuth = registerChoice ?? hasProfiles;
  const [plan, setPlan] = useState(() => ({
    ...defaults('load'),
    profileId: profiles.find((p) => p.host.trim() && isSingleRegistration(p.registrationPolicy))?.id ?? '',
  }));
  const [chosen, setChosen] = useState(initialScenarioId);
  const library = useConfigurations();
  const [restored, setRestored] = useState<FlowSetup>();
  const [verified, setVerified] = useState(false);
  const [review, setReview] = useState<RunSpec>();
  const [record, setRecord] = useState(false);
  const target = review && recordingTarget(review.flow.nodes);
  const roots = review?.flow.nodes.filter(n => isStartSourceNodeType(n.type)) ?? [];
  const destinations = useMemo(() => {
    if (!review) return;
    const steps = new Map(review.flow.nodes.map(node => [node.id, node.data]));
    const targets = new Map<string, string>();
    for (const edge of review.flow.edges) {
      const step = steps.get(edge.target);
      const dispatch = steps.get(edge.source)?.dispatch;
      if (dispatch && typeof dispatch === 'object') {
        if ('target' in dispatch && typeof dispatch.target === 'string') targets.set(edge.source, dispatch.target);
      } else if (step?.command === 'MakeCall' && typeof step.number === 'string') targets.set(edge.source, step.number);
    }
    return targets;
  }, [review]);
  const canIsolate = roots.length > 1 && roots.every(n => getPoolRole(n.type, n.data));
  const preflight = roots.some(n => n.type === 'phonePool' && n.data.register !== false);
  const waiting = roots.some(n => n.data.startPaused === true && n.data.poolRole !== 'uas');
  const automatic = roots.some(n => (n.data.poolRole === 'uac' || n.data.dispatch) && !n.data.startPaused);
  const [edits, setEdits] = useState<Record<string, Partial<StartPoolNodeData>>>({});
  const api = useScenarioApi();
  const catalog = useQuery({ queryKey: ['desk', 'scenarios', current?.id], queryFn: api.listScenarios, enabled: !!current });
  const source = catalog.data?.find((s) => s.id === chosen);
  const term = search.trim().toLowerCase();
  const matches = term ? catalog.data?.filter((s) => s.name.toLowerCase().includes(term)) : catalog.data;
  const builtins = useBuiltInChecks(mode === 'saved');
  const query = useQuery({
    queryKey: ['desk', 'scenario', current?.id, chosen, source?.updated_at],
    queryFn: () => api.loadScenario(chosen),
    enabled: mode === 'saved' && !!source,
    gcTime: 0,
  });
  const selected = useMemo(() => {
    if (!query.data || query.data.id !== chosen) return;
    try {
      const { flow, errors } = prepareScenario(query.data.flow_data, profiles, messages);
      const base = withRecording(flow, undefined);
      const nodes = base.nodes.map((n) => (edits[n.id] ? { ...n, data: { ...n.data, ...edits[n.id] } } : n));
      return {
        flow: { nodes, edges: flow.edges },
        template: nodes.some(n => isRoleTemplate(n.type, n.data)),
        errors,
        legs: describeScenario(JSON.stringify({ nodes, edges: flow.edges }), profiles, locale),
        pools: nodes.filter((n) => isPoolNodeType(n.type) && !n.data.template && !n.data.managedReceiver && n.data.poolRole !== 'uas'),
      };
    } catch {
      return;
    }
  }, [query.data, chosen, profiles, messages, edits, locale]);
  const scenarioAuth = useMemo(() => {
    const registering = selected?.flow.nodes.filter(registers);
    return registering?.length ? registering.some((node) => node.data.registerAuth === true) : undefined;
  }, [selected]);
  const profile = plan.profileId || library.current
    ? profiles.find((p) => p.id === plan.profileId)
    : profiles.find((p) => p.host.trim() && isSingleRegistration(p.registrationPolicy));
  const endpoint = useMemo(() => JSON.stringify(profile), [profile]);
  const single = mode === 'basic';
  const registration = mode === 'register';
  const saved = mode === 'saved';
  const template = saved && (!!restored || selected?.template);
  const soak = mode === 'soak' || activeSoak;
  const dr = mode === 'dr' && !activeSoak;
  const preset = presets.find((p) => p[0] === mode);
  const name = library.current || (saved ? (restored?.name ?? source?.name) : preset?.[ko ? 2 : 3]);
  const listen = !registration && plan.match.mode === 'listen';
  const count = (listen ? 0 : groupSize(plan.caller)) + (usesPeer(plan) ? groupSize(plan.receiver) : 0);
  const profileLabel = profile
    ? `${profile.host}:${getPbxPort(profile.port, profile.transport)} · ${profile.transport}`
    : '';
  const issue =
    current?.production !== false
      ? ko
        ? '시험 전용 작업공간으로 전환하세요.'
        : 'Select a non-production workspace.'
      : running || busy || scheduled
        ? ko
          ? '다른 실행 또는 예약 시험을 먼저 종료하세요.'
          : 'Stop the active or scheduled test first.'
        : saved
          ? restored ? undefined : !source
            ? ko
              ? '실행할 시나리오를 선택하세요.'
              : 'Choose a saved scenario.'
            : !selected || query.isError || !selected.legs.length || (!template && builtins === null)
              ? ko
                ? '시나리오와 PBX 설정을 확인하세요.'
                : 'Check the scenario and PBX settings.'
              : (selected.errors[0]?.message ??
                selected.pools.map((p) => poolPerformanceIssue(p.data, locale)).find(Boolean))
          : !profile?.host || !isSingleRegistration(profile.registrationPolicy)
            ? ko
              ? '단일 등록 PBX를 선택하세요.'
              : 'Select a single registrar.'
            : (groupError(plan.caller, plan.receiver, plan.match, registration, ko) ?? setupIssue(plan, locale));
  useEffect(() => {
    if (activeSoak) setMode('soak');
  }, [activeSoak]);
  const start = useMutation({
    mutationFn: (spec: RunSpec) => launch(spec, locale),
    onError: (e) => toast.error(formatRegisterProfileError(e, messages.registerProfiles.errors)),
  });
  function selectScenario(id: string) {
    setChosen(id);
    setRestored(undefined);
    setEdits({});
    library.setCurrent('');
    useDeskSession.setState({ error: undefined });
  }
  function selectConfig(item: Configuration) {
    selectScenario('');
    library.setCurrent(item.name);
    setRegisterChoice(item.registerAuth);
    if (item.kind === 'flow') {
      setRestored(item);
      setMode('saved');
    } else {
      setMode(item.plan.mode);
      setPlan(item.plan);
    }
  }
  function switchTo(next: Mode) {
    if (mode === next) return;
    library.setCurrent('');
    setRestored(undefined);
    useDeskSession.setState({ error: undefined });
    if (next !== 'soak' && next !== 'dr' && next !== 'saved' && next !== plan.mode) {
      const fresh = defaults(next);
      setPlan({
        ...fresh,
        profileId: plan.profileId,
        codec: plan.codec,
        audio: plan.audio,
        measure: plan.measure,
        ...(plan.mode !== 'basic' && next !== 'basic'
          ? { caller: plan.caller, receiver: plan.receiver, match: plan.match }
          : {}),
      });
    }
    setMode(next);
  }
  function change(patch: Partial<Setup>) {
    useDeskSession.setState({ error: undefined });
    setPlan((prev) => {
      return { ...prev, ...patch, profileId: patch.profileId ?? profile?.id ?? prev.profileId };
    });
  }
  function save() {
    const title = library.current || `${name} · ${listen ? plan.receiver.startDn : plan.caller.startDn}`;
    return library.save(packQuick(title, { ...plan, profileId: profile?.id ?? '' }, registerAuth), library.current);
  }
  function reviewTemplate(spec: RunSpec) {
    if (issue) return;
    setVerified(false);
    setRecord(false);
    setReview(spec);
  }
  function prepare() {
    if (issue || !name || template) return;
    setVerified(false);
    setRecord(false);
    if (saved && selected) {
      const checks =
        builtins?.get(chosen) ||
        (selected.legs.every((leg) => !leg.dialed) && selected.legs.some((leg) => leg.registered)
          ? 'REGISTER=200'
          : defaultCallExpectations(selected.flow.nodes));
      const nodes = selected.flow.nodes.map(node => node.data.poolRole === 'uac' && node.data.startPaused === undefined
        ? { ...node, data: { ...node.data, startPaused: true } } : node);
      setReview({ name, flow: { ...selected.flow, nodes }, checks: checks.split('\n'), registerScenarioId: chosen });
    } else if (profile) {
      setReview({
        name: library.current || (listen
          ? `UAS · ${profile.name || profile.host} · ${plan.receiver.startDn}–${plan.receiver.endDn}`
          : `${name} · ${profile.name || profile.host} · ${plan.caller.startDn}–${plan.caller.endDn}`),
        flow: compose(plan, profile, registerAuth),
        checks: registration ? ['REGISTER=200'] : listen ? ['REGISTER=200', 'CALL RX INVITE -> TX INVITE=200 -> RX ACK'] : ['REGISTER=200', 'INVITE=200', 'BYE=200'],
        registerScenarioId: DESK_SCENARIO_ID,
      });
    }
  }
  const suiteRun = useSuiteRunStore((state) => state.run);
  const suiteMonitor = !run && !activeSoak && suiteRun && (
    <SuiteMonitor
      onBack={() => {
        setExternalRunId('');
        useSuiteRunStore.getState().reset();
        useExecutionStore.getState().actions.reset({ clearInspection: true });
      }}
    />
  );
  const externalMonitor = !run && !activeSoak && !suiteRun && externalRunId && (
    <ScenarioMonitor
      scenarioId={externalRunId}
      scenarioName={catalog.data?.find((item) => item.id === externalRunId)?.name}
      running={running && activeExecutionId === externalRunId}
      onBack={() => {
        setExternalRunId('');
        useExecutionStore.getState().actions.reset({ clearInspection: true });
      }}
    />
  );
  const live = run && (
      <LiveDesk
        key={run.runId}
        {...run}
        pending={!run.outcome && !run.startError}
        onBack={() => {
          if (run.outcome || run.startError) useDeskSession.setState({ run: undefined });
        }}
      />
    );
  if (suiteMonitor) return suiteMonitor;
  if (externalMonitor) return externalMonitor;
  if (live && !template) return live;
  return (
    <>
    {live}
    <div className={cn('operator-surface @container/desk h-full min-h-0 min-w-0 flex-col text-[13px] tabular-nums', live ? 'hidden' : 'flex')}>
      <header className="operator-bar shrink-0">
        <div className={cn(frame, 'flex flex-wrap items-center gap-2 py-3')}>
          <span className="grid size-8 place-items-center rounded-[10px] bg-accent text-[var(--accent-text)]">
            <Gauge aria-hidden className="size-[18px]" />
          </span>
          <h1 className="text-lg font-semibold tracking-tight">{ko ? '성능 시험' : 'Performance testing'}</h1>
          <span className="ml-1 hidden max-w-40 truncate border-l pl-3 text-xs text-muted-foreground @min-[42rem]/desk:block">
            {current?.name}
          </span>
          <div className="flex-1" />
          {!soak && !dr && (saved && !template
            ? scenarioAuth !== undefined && <ProfileChip scenarioId={chosen} enabled={scenarioAuth} />
            : <ProfileChip scenarioId={DESK_SCENARIO_ID} enabled={registerAuth} onEnabledChange={setRegisterChoice} />)}
          {!activeSoak && (
            <>
              <div role="group" aria-label={ko ? '시험 방식' : 'Test method'} className="flex rounded-lg bg-muted p-0.5">
                <Button size="sm" variant="ghost" className="text-xs aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-xs" aria-pressed={saved} onClick={() => switchTo('saved')}>
                  <BookOpen />{ko ? '시험 구성' : 'Configurations'}
                </Button>
                <Button size="sm" variant="ghost" className="text-xs aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-xs" aria-pressed={!saved} onClick={() => saved && switchTo(plan.mode)}>
                  <Gauge />{ko ? '빠른 시험' : 'Quick test'}
                </Button>
              </div>
            </>
          )}
        </div>
      </header>
      {!activeSoak && !saved && (
        <nav
          className={cn(frame, 'grid shrink-0 grid-cols-3 gap-2 py-4 @min-[57rem]/desk:grid-cols-6')}
          aria-label={ko ? '시험 유형' : 'Test type'}
        >
          {presets.map(([key, Icon, kr, en, krSub, enSub]) => (
            <Button
              type="button"
              variant="ghost"
              size="custom"
              key={key}
              aria-pressed={mode === key}
              onClick={() => switchTo(key)}
              className="group min-w-0 cursor-pointer justify-start rounded-xl border bg-card/65 px-2.5 py-2.5 text-left font-normal whitespace-normal text-muted-foreground hover:border-primary/40 hover:bg-card aria-pressed:border-primary/60 aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-xs @min-[72rem]/desk:gap-3 @min-[72rem]/desk:px-3.5"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border/70 bg-card group-aria-pressed:border-primary group-aria-pressed:bg-primary group-aria-pressed:text-primary-foreground">
                <Icon aria-hidden className="size-4" />
              </span>
              <span className="grid min-w-0 gap-0.5">
                <span className="text-[13px] font-semibold tracking-tight text-foreground group-aria-pressed:text-[var(--accent-text)]">
                  {ko ? kr : en}
                </span>
                <span className="hidden truncate text-[11px] @min-[42rem]/desk:block">{ko ? krSub : enSub}</span>
              </span>
            </Button>
          ))}
        </nav>
      )}
      {soak ? (
        <SoakPanel embedded preset={profile ? 'call' : 'loopback'} />
      ) : dr ? (
        <div className="min-h-0 flex-1">
          <PhoneWorkspace failover />
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto" key={mode}>
            <div className={cn(frame, 'space-y-4 pb-6')}>
              {saved ? (
                <div className="grid min-w-0 items-start gap-4 pt-4 @min-[50rem]/desk:grid-cols-[16rem_minmax(0,1fr)] @min-[72rem]/desk:grid-cols-[19rem_minmax(0,1fr)]">
                  <section className="operator-panel grid min-w-0 gap-3 p-3 @min-[50rem]/desk:sticky @min-[50rem]/desk:top-4 @min-[50rem]/desk:max-h-[calc(100dvh-11rem)] @min-[50rem]/desk:overflow-y-auto">
                    <ConfigurationLibrary library={library} onSelect={selectConfig} onNew={() => {
                      selectScenario('');
                      setSearch('');
                      document.getElementById('desk-flow-search')?.focus();
                    }} />
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-semibold">{ko ? '시나리오' : 'Scenarios'}</h2>
                      <Button asChild size="sm" variant="ghost" className="text-xs text-[var(--accent-text)]">
                        <Link to="/flow">{ko ? '목록 관리' : 'Library'}</Link>
                      </Button>
                    </div>
                    <Input id="desk-flow-search" type="search" className="h-8" placeholder={ko ? '이름으로 검색' : 'Search by name'} aria-label={ko ? '시나리오 검색' : 'Search scenarios'} value={search} onChange={event => setSearch(event.target.value)} />
                    <div className="grid max-h-44 min-w-0 gap-1 overflow-y-auto @min-[50rem]/desk:max-h-[max(10rem,calc(100dvh-21rem))]">
                      {matches?.map(s => (
                        <Button key={s.id} variant="ghost" size="custom" className={cn('min-w-0 cursor-pointer justify-start rounded-lg px-3 py-2.5 text-left text-[13px] font-medium whitespace-normal', chosen === s.id && 'operator-selection')}
                          aria-pressed={chosen === s.id} onClick={() => {
                            if (chosen === s.id) return;
                            selectScenario(s.id);
                          }}>
                          <span className="min-w-0 wrap-anywhere">{s.name}</span>
                        </Button>
                      ))}
                      {matches?.length === 0 && <p className="p-2 text-xs text-muted-foreground">{term ? (ko ? '검색 결과 없음' : 'No matches') : (ko ? '저장한 시나리오가 없습니다.' : 'No saved scenarios.')}</p>}
                    </div>
                    {(catalog.isError || query.isError) && (
                      <Button
                        variant="outline"
                        onClick={() => void (catalog.isError ? catalog.refetch() : query.refetch())}
                      >
                        {ko ? '다시 조회' : 'Retry'}
                      </Button>
                    )}
                  </section>
                  <div className="min-w-0 space-y-4">
                    {restored ? (
                      <StoredTemplateSetup key={`${restored.name}:${profileKey}`} setup={restored} testName={name}
                        profiles={profiles} scenarios={catalog.data ?? []} registerAuth={registerAuth} onReview={reviewTemplate}
                        onSave={item => void library.save(item, library.current)} />
                    ) : !source ? (
                      <section className="operator-panel grid min-h-64 place-content-center justify-items-center gap-3 p-6 text-center">
                        <BookOpen aria-hidden className="size-7 text-[var(--accent-text)]" />
                        <h2 className="text-base font-semibold">{ko ? '시험할 시나리오를 선택하세요' : 'Choose a scenario to test'}</h2>
                        <p className="text-sm text-muted-foreground">{ko ? '발신·착신 흐름을 선택한 뒤 그룹마다 PBX와 내선 번호를 배정하세요.' : 'Choose a flow, then assign a PBX and extensions to each group.'}</p>
                        <Button asChild variant="outline" size="sm"><Link to="/flow">{ko ? '시나리오 만들기' : 'Create a scenario'}</Link></Button>
                      </section>
                    ) : selected?.template ? (
                      <TemplateSetup
                        key={`${current?.id}:${chosen}:${source.updated_at}:${profileKey}`}
                        source={{ id: source.id, name: source.name, flow: selected.flow, legs: selected.legs }}
                        profiles={profiles}
                        scenarios={catalog.data ?? []}
                        registerAuth={registerAuth}
                        testName={name}
                        onSave={item => void library.save(item, library.current)}
                        onReview={reviewTemplate}
                      />
                    ) : (
                      <section className="operator-panel min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
                          <h2 className="min-w-0 text-base font-semibold wrap-anywhere">{source.name}</h2>
                          <Button asChild variant="outline" size="sm"><Link to="/flow/$id" params={{ id: source.id }} search={{ name: source.name }}>{ko ? '흐름 편집' : 'Edit flow'}</Link></Button>
                        </div>
                        {query.isPending && <p role="status" className="p-5">{ko ? '불러오는 중…' : 'Loading…'}</p>}
                        <div className="grid min-w-0 items-start gap-5 p-5 @min-[66rem]/desk:grid-cols-2">
                          {selected?.legs.map((leg, i) => <RouteSummary key={`${leg.id}-${i}`} leg={leg} />)}
                        </div>
                      </section>
                    )}
                    {selected?.pools.map((n) => (
                      <section key={n.id} className="operator-panel space-y-3 p-5">
                        <p className="font-mono text-xs text-muted-foreground">{String(n.data.label || n.id)}</p>
                        <PoolPerformanceFields
                          data={n.data}
                          onUpdate={(patch) => setEdits((prev) => ({ ...prev, [n.id]: { ...prev[n.id], ...patch } }))}
                        />
                      </section>
                    ))}
                    {selected && !template && <p className="flex items-center gap-2 text-xs text-muted-foreground">
                      <BookOpen aria-hidden className="size-4 shrink-0" />
                      {selected.pools.length
                        ? (ko ? '부하 변경은 이번 시험에만 적용됩니다.' : 'Load changes apply only to this run.')
                        : selected.flow.nodes.some(n => n.data.poolRole === 'uas')
                          ? (ko ? 'UAS는 발신 부하 없이 외부 착신을 반복 수신합니다.' : 'UAS listens for external calls without generating traffic.')
                          : (ko ? 'CPS와 동시 통화 수를 조정하려면 편집기에서 Pool 노드를 사용하세요.' : 'For CPS and concurrency controls, use a pool node in the editor.')}
                    </p>}
                  </div>
                </div>
              ) : (
                <DeskSetup key={endpoint} plan={plan} profile={profile} profiles={profiles} patch={change} disabled={busy} />
              )}
              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-3 rounded-lg border border-destructive/25 p-3 text-destructive"
                >
                  <CircleAlert className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 break-words">{error}</span>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={ko ? '닫기' : 'Dismiss'}
                    onClick={() => useDeskSession.setState({ error: undefined })}
                  >
                    <X />
                  </Button>
                </div>
              )}
            </div>
          </div>
          <footer className="shrink-0 border-t bg-card/90 backdrop-blur-xl">
            <div className={cn(frame, 'flex flex-wrap items-center gap-2 py-3')}>
              <div className="mr-auto flex min-w-0 flex-1 basis-52 items-center gap-2.5">
                {issue ? (
                  <CircleAlert className="size-4 shrink-0 text-[var(--flow-event-ink)]" />
                ) : (
                  <Check className="size-4 shrink-0 text-[var(--flow-success-text)]" />
                )}
                <div className="min-w-0" role="status">
                  <p className="font-medium break-words">
                    {issue ||
                      (saved
                        ? name
                        : ko
                          ? `등록 예정 ${count.toLocaleString()}대`
                          : `${count.toLocaleString()} phones to register`)}
                  </p>
                  {!issue && template && <p className="text-xs text-muted-foreground">
                    {ko ? '시작 DN만 입력하면 한 대로 시험합니다. 배정한 번호는 원본에 저장되지 않습니다.' : 'Leave End DN blank for one line. Assignments are not saved to the scenario.'}
                  </p>}
                  {!issue && !saved && (
                    <p className="text-xs text-muted-foreground">
                      {profileLabel}
                      {!registration && !listen &&
                        !single &&
                        ` · ${plan.load.cps} CPS · ${ko ? '최대 동시' : 'Max active'} ${plan.load.concurrencyCall}`}
                    </p>
                  )}
                </div>
              </div>
              {!saved && (
                <Button variant="outline" className="rounded-lg" onClick={() => void save()} disabled={!!issue}>
                  <Save />
                  {ko ? '설정 저장' : 'Save setup'}
                </Button>
              )}
              <Button
                className="min-w-32 rounded-lg shadow-sm"
                disabled={!!issue || start.isPending || (saved && !template && !builtins)}
                form={template ? 'bind-roles' : undefined}
                type={template ? 'submit' : 'button'}
                onClick={template ? undefined : prepare}
              >
                <Play className="size-4 fill-current" />
                {template ? (ko ? '실행 전 확인' : 'Review run') : registration ? (ko ? '등록 시작' : 'Start registration') : !saved && listen ? (ko ? '수신 시작' : 'Start listening') : ko ? '시험 시작' : 'Start test'}
              </Button>
            </div>
          </footer>
        </>
      )}
      <Dialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open) setReview(undefined);
        }}
      >
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle>{ko ? '실행 전 점검' : 'Preflight'}</DialogTitle>
          <DialogDescription>{review?.name}</DialogDescription>
          {review && preflight && <DeskPreflight flow={review.flow} scenarioId={review.registerScenarioId} onReady={setVerified} />}
          <form id="desk-review" className="grid gap-2" onSubmit={event => {
            event.preventDefault();
            if (!review || issue || start.isPending || (preflight && !verified)) return;
            setReview(undefined);
            start.mutate({ ...review, flow: withRecording(review.flow, record ? target : undefined) });
          }}>
            {roots.map((n) => (getPoolRole(n.type, n.data) || !!n.data.dispatch) && review ? (
              <RoleReview key={n.id} node={n} bound={template}
                destination={destinations?.get(n.id)}
                onChange={manual => setReview({
                ...review, flow: { ...review.flow, nodes: review.flow.nodes.map(node => node === n
                  ? { ...node, data: { ...node.data, startPaused: manual } } : node) },
              })} onSolo={canIsolate ? () => {
                setRecord(false);
                setReview(isolateRole(review, n.id));
              } : undefined} />
            ) : (
                <div className="flex items-center gap-3 rounded-lg border bg-muted/40 p-3 text-sm" key={n.id}>
                  <Server className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 break-all">
                    <p className="font-medium">{String(n.data.label || n.id)}</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {n.data.pbxHost
                        ? `${n.data.pbxHost}:${getPbxPort(String(n.data.pbxPort ?? ''), String(n.data.pbxTransport ?? 'UDP'))} · ${n.data.pbxTransport || 'UDP'}`
                        : String(n.type)}
                    </p>
                  </div>
                </div>
              ))}
          </form>
          <p className="text-sm">
            {waiting && !automatic
              ? ko ? '먼저 단말을 등록합니다. 인증 결과를 확인한 뒤 상황판에서 발신을 시작하세요.' : 'Register first. Check authentication, then start calls on the monitor.'
              : roots.length === 1 && roots[0].data.poolRole === 'uas'
              ? ko ? 'UAS만 등록합니다. 발신하지 않습니다.' : 'Registers only the UAS. No outbound calls.'
              : registration
              ? ko
                ? '등록만 진행하고 통화하지 않습니다.'
                : 'Registers without placing calls.'
              : saved
                ? ko
                  ? '선택한 시나리오의 SIP 요청을 실제로 전송합니다.'
                  : 'This sends real SIP traffic.'
                : ko
                  ? `실제 발신을 최대 ${plan.load.maxCall}회 시도합니다.`
                  : `Up to ${plan.load.maxCall} real call attempts.`}
          </p>
          {target && (
            <section className="space-y-2 rounded-xl border bg-muted/30 p-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                <AudioLines className="size-4 text-[var(--accent-text)]" aria-hidden />
                {ko ? '이번 시험만 녹취 저장' : 'Record this run only'}
                <Switch className="ml-auto" checked={record} onCheckedChange={setRecord} />
              </label>
              <p className="text-xs leading-5 text-muted-foreground">
                {!record
                  ? ko
                    ? '통화 음성은 저장하지 않습니다. 음원 송출과 RTP 측정 설정은 그대로 유지합니다.'
                    : 'No call audio is saved. Playback and RTP measurement are unchanged.'
                  : ko
                    ? `동의받은 통화만 녹취하세요. ${target === 'MakeCall' ? '발신' : '착신'} 단말의 수신(L)·송신(R)을 스테레오 WAV로 저장합니다. 종료 후 SIP 흐름도와 실행 로그에서 들을 수 있습니다.`
                    : `Record only with permission. ${target === 'MakeCall' ? 'Calling' : 'Answering'} endpoints save stereo WAV (RX left, TX right). Listen in the SIP ladder or run logs after hangup.`}
              </p>
              {record && (
                <p className="text-xs font-medium text-[var(--flow-event-ink)]">
                  {ko
                    ? '통화당 분당 약 1.92 MB · 대규모 시험에서는 디스크 쓰기 부하가 증가합니다.'
                    : 'About 1.92 MB per minute per call. Recording adds disk I/O during load tests.'}
                </p>
              )}
            </section>
          )}
          <div className="sticky -bottom-6 -mx-6 -mb-6 flex flex-wrap justify-end gap-2 border-t bg-card px-6 py-4">
            <Button variant="outline" onClick={() => setReview(undefined)}>
              {ko ? '취소' : 'Cancel'}
            </Button>
            <Button
              disabled={!!issue || start.isPending || !review || (preflight && !verified)}
              type="submit"
              form="desk-review"
            >
              {waiting && !automatic ? (ko ? '단말 등록' : 'Register lines') : automatic ? (ko ? '등록 후 발신' : 'Register and dial') : ko ? '확인 후 실행' : 'Confirm and run'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
    </>
  );
}
