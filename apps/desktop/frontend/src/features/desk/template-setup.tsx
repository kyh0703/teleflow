import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { SettingsLink } from '@/features/settings/components/settings-link';
import type { Node, Edge } from '@xyflow/react';
import { CopyPlus, KeyRound, Plus, Trash2, Gauge, Pencil, Network, Save } from 'lucide-react';
import { packFlow, summarizeGroups, type FlowSetup } from './configurations';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/lib/i18n/provider';
import { useScenarioApi, type ScenarioListItem } from '@/features/scenario/hooks/use-scenario-api';
import { PoolPerformanceFields } from '@/features/scenario/builder/components/properties/pool-performance-fields';
import { defaultCallExpectations } from '@/features/scenario/builder/lib/call-expectations';
import { prepareScenario } from '@/features/scenario/builder/lib/prepare-scenario';
import { validateScenario } from '@/features/scenario/builder/lib/validation';
import { isRoleTemplate } from '@/features/scenario/builder/types/scenario';
import { describeScenario } from '@/features/scenario/components/scenario-outline';
import { getPbxProfileLabel } from '@/features/settings/pbx-profile';
import { isSingleRegistration } from '@/features/settings/pbx-redundancy';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { GroupEditor } from './group-editors';
import { groupSize, type Group } from './group-input';
import { materialize, type RoleBinding } from './materialize';
import { withRecording } from './plan';
import type { RunSpec } from './session';

type Template = {
  name: string;
  id: string;
  flow: { nodes: Node[]; edges: Edge[] };
  legs: ReturnType<typeof describeScenario>;
};

type Props = {
  source: Template;
  scenarios: ScenarioListItem[];
  profiles: PbxInstanceSettings[];
  onReview: (spec: RunSpec) => void;
  onSave?: (setup: FlowSetup) => void;
  testName?: string;
  restored?: { sources: Template[]; groups: RoleBinding[] };
};

const blank = (): Group => ({ startDn: '', endDn: '', authPassword: '' });
const asRange = (group: Group) => group.endDn ? group : { ...group, endDn: group.startDn };
const field = 'grid min-w-0 gap-1.5 text-xs font-medium';

function bindingFor(source: Template, root: Node, profileId: string): RoleBinding {
  return {
    id: crypto.randomUUID(), scenarioId: source.id, rootId: root.id,
    label: String(root.data.label || source.name), profileId,
    group: blank(), target: '', registerCps: '1', startPaused: root.data.poolRole === 'uac',
    load: root.data.poolRole === 'uac' ? { cps: 1, concurrencyCall: 1 } : {},
  };
}

function assignedLoad(binding: RoleBinding, size: number) {
  const { load } = binding;
  return load.cps !== undefined && load.maxCall === undefined ? { ...load, maxCall: Math.max(1, size) } : load;
}

function Assignment({ binding, source, profiles, update, duplicate, remove }: {
  binding: RoleBinding;
  source: Template;
  profiles: PbxInstanceSettings[];
  update: (next: RoleBinding) => void;
  duplicate: () => void;
  remove?: () => void;
}) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const [accounts, setAccounts] = useState(false);
  const [editing, setEditing] = useState(!binding.group.startDn || !binding.profileId || !!binding.requireAuth);
  const { group } = binding;
  const dn = asRange(group);
  const size = groupSize(dn);
  const load = assignedLoad(binding, size);
  const root = source.flow.nodes.find(node => node.id === binding.rootId)!;
  const outbound = root.data.poolRole === 'uac';
  const leg = source.legs.find(item => item.id === root.id);
  const patch = (change: Partial<RoleBinding>) => update({ ...binding, ...change });
  const step = load.loadPlan?.stages?.[0];
  const needsAuth = binding.requireAuth && !group.authPassword && !group.dnAccounts?.length;
  if (!editing) return <section aria-label={binding.label} className="operator-panel flex flex-wrap items-center gap-3 p-4">
    <Badge variant="secondary" className={outbound ? 'bg-[var(--flow-phone)] font-mono text-[var(--flow-phone-ink)]' : 'bg-[var(--flow-command)] font-mono text-[var(--flow-command-ink)]'}>{outbound ? 'UAC' : 'UAS'}</Badge>
    <div className="min-w-0 flex-1 basis-44">
      <h3 className="truncate text-sm font-semibold">{binding.label}</h3>
      <p className="mt-1 truncate text-xs text-muted-foreground">{source.name} · {profiles.find(p => p.id === binding.profileId)?.name || (ko ? 'PBX 확인' : 'Check PBX')}</p>
    </div>
    <div className="min-w-0 flex-1 basis-44">
      <p className="font-mono text-sm font-semibold">{dn.startDn}{dn.endDn !== dn.startDn && `–${dn.endDn}`}{outbound && ` → ${binding.target}`}</p>
      <p className="mt-1 text-xs text-muted-foreground">{outbound ? `${step?.cps ?? load.cps} CPS · ${ko ? '동시' : 'Concurrent'} ${step?.concurrent ?? load.concurrencyCall}` : ko ? '반복 수신' : 'Listen continuously'} · {binding.startPaused ? (ko ? '수동' : 'Manual') : (ko ? '자동' : 'Auto')}</p>
    </div>
    <Button type="button" size="icon-sm" variant="ghost" aria-label={ko ? '그룹 복제' : 'Duplicate group'} onClick={duplicate}><CopyPlus /></Button>
    <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil />{ko ? '편집' : 'Edit'}</Button>
  </section>;
  return <section aria-label={binding.label} className="operator-panel @container/group min-w-0 overflow-hidden">
    <header className="flex flex-wrap items-center gap-2 border-b bg-muted/25 px-4 py-2.5">
      <Badge variant="secondary" className={outbound ? 'bg-[var(--flow-phone)] font-mono text-[var(--flow-phone-ink)]' : 'bg-[var(--flow-command)] font-mono text-[var(--flow-command-ink)]'}>{outbound ? 'UAC' : 'UAS'}</Badge>
      <Input aria-label={ko ? '그룹 이름' : 'Group name'} maxLength={80} value={binding.label} onChange={event => patch({ label: event.target.value })}
        className="h-8 min-w-24 flex-1 border-transparent px-2 font-semibold shadow-none hover:border-input" />
      <span className="text-xs text-muted-foreground">{ko ? `단말 ${size.toLocaleString(locale)}대` : `${size.toLocaleString(locale)} lines`}</span>
      <Button size="sm" type="button" variant="outline" onClick={duplicate} className="text-xs"><CopyPlus />{ko ? '그룹 복제' : 'Duplicate group'}</Button>
      <Button size="icon-sm" type="button" variant="ghost" disabled={!remove} aria-label={ko ? '그룹 제거' : 'Remove group'} onClick={remove} className="text-muted-foreground hover:text-destructive"><Trash2 /></Button>
      <Button type="button" size="sm" variant="secondary" disabled={!binding.label.trim() || !binding.profileId || !size || (outbound && !binding.target) || !!needsAuth} onClick={() => setEditing(false)}>{ko ? '접기' : 'Collapse'}</Button>
    </header>
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium"><Network className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{source.name}</span></span>
        <span className="break-words font-mono text-muted-foreground">{leg?.steps.join(' → ')}</span>
        {leg?.branches.map((branch, i) => <span key={i} className="text-[var(--flow-event-ink)]">{ko ? '실패 시' : 'On failure'} · {branch}</span>)}
      </div>
      <div className="grid grid-cols-2 items-end gap-3 @min-[38rem]/group:grid-cols-[1.6fr_1fr_1fr_1.2fr]">
        <div className={field}>
          <span>PBX</span>
          <Select value={binding.profileId} onValueChange={profileId => {
            if (binding.profileId !== profileId) patch({ profileId, group: { startDn: group.startDn, endDn: group.endDn, authPassword: '' } });
          }}>
            <SelectTrigger aria-label="PBX" className="w-full min-w-0"><SelectValue placeholder={ko ? 'PBX 선택' : 'Select PBX'} /></SelectTrigger>
            <SelectContent>{profiles.map(profile => <SelectItem key={profile.id} value={profile.id}>{getPbxProfileLabel(profile)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <label className={field}>{ko ? '시작 DN' : 'Start DN'}
          <Input inputMode="numeric" className="font-mono" readOnly={!!group.dnAccounts} placeholder={outbound ? '4000' : '5000'} value={group.startDn}
            onChange={event => patch({ group: { ...group, startDn: event.target.value.trim() } })} />
        </label>
        <label className={field}>{ko ? '끝 DN' : 'End DN'}
          <Input inputMode="numeric" className="font-mono" readOnly={!!group.dnAccounts} placeholder={ko ? '단일 시 생략' : 'Optional'} value={group.endDn}
            onChange={event => patch({ group: { ...group, endDn: event.target.value.trim() } })} />
        </label>
        {outbound ? <label className={field}>{ko ? '발신 대상 번호' : 'Destination'}
          <Input type="tel" placeholder="8000" className="font-mono" value={binding.target} onChange={event => patch({ target: event.target.value.trim() })} />
        </label> : <span className="flex min-h-9 items-center text-xs leading-5 text-muted-foreground">{ko ? '종료할 때까지 반복 수신' : 'Listen until stopped'}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <Dialog open={accounts} onOpenChange={setAccounts}>
          <DialogTrigger asChild><Button type="button" size="sm" variant="outline" className="text-xs aria-invalid:text-destructive" aria-invalid={needsAuth}><KeyRound />{needsAuth ? (ko ? '인증 재입력' : 'Re-enter credentials') : group.dnAccounts ? `CSV · ${size}` : group.authPassword ? (ko ? '공통 인증 설정됨' : 'Shared credentials') : ko ? '인증 · CSV' : 'Credentials · CSV'}</Button></DialogTrigger>
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md"><GroupEditor key={binding.profileId} title={binding.label} group={dn} disabled={false} onApply={next => { patch({ group: next, requireAuth: false }); setAccounts(false); }} /></DialogContent>
        </Dialog>
        <label className="flex items-center gap-2">{ko ? '등록 속도' : 'Register rate'}
          <Input type="number" min={1} max={1000} className="h-8 w-20 tabular-nums" value={binding.registerCps} onChange={event => patch({ registerCps: event.target.value })} />
          <span className="text-muted-foreground">REG/s</span>
        </label>
        <label className="ml-auto flex items-center gap-2 font-medium">{ko ? '등록 후 수동 시작' : 'Start manually after registration'}
          <Switch checked={binding.startPaused} onCheckedChange={startPaused => patch({ startPaused })} />
        </label>
      </div>
    </div>
    {outbound && <Disclosure className="border-t" triggerClassName="rounded-none bg-muted/20 px-4 py-3 text-xs hover:bg-muted/60" contentClassName="border-t p-4"
      title={<><Gauge className="size-4" />{ko ? '발신 부하' : 'Outbound load'}<span className="ml-auto font-mono font-semibold text-[var(--accent-text)]">{step?.cps ?? load.cps} CPS · {ko ? '동시' : 'Concurrent'} {step?.concurrent ?? load.concurrencyCall} · {ko ? '최대' : 'Max'} {load.maxCall}</span></>}>
      <PoolPerformanceFields data={load} onUpdate={change => patch({ load: { ...binding.load, ...change } })} />
    </Disclosure>}
  </section>;
}

function AddFlow({ scenarios, profiles, onAdd }: Pick<Props, 'scenarios' | 'profiles'> & { onAdd: (source: Template, root: Node) => void }) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const { loadScenario } = useScenarioApi();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState('');
  const item = scenarios.find(s => s.id === id);
  const query = useQuery({
    queryKey: ['desk', 'scenario', item?.project_id, id, item?.updated_at],
    queryFn: () => loadScenario(id), enabled: open && !!item, gcTime: 0,
    select: scenario => {
      const { flow, errors } = prepareScenario(scenario.flow_data, profiles, messages);
      return { id: scenario.id, name: scenario.name, flow, errors, legs: describeScenario(scenario.flow_data, profiles, locale) };
    },
  });
  const data = query.data;
  const roots = data?.flow.nodes.filter(n => isRoleTemplate(n.type, n.data));
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button size="sm" variant="outline" type="button"><Plus />{ko ? '흐름 추가' : 'Add flow'}</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader><DialogTitle>{ko ? '흐름 추가' : 'Add flow'}</DialogTitle>
        <DialogDescription>{ko ? '저장한 시나리오에서 이 시험에 사용할 발신 또는 착신 흐름을 선택하세요.' : 'Select an outbound or inbound flow from a saved scenario.'}</DialogDescription>
      </DialogHeader>
      <Select value={id} onValueChange={setId}>
        <SelectTrigger aria-label={ko ? '시나리오' : 'Scenario'} className="w-full"><SelectValue placeholder={ko ? '시나리오 선택' : 'Select a scenario'} /></SelectTrigger>
        <SelectContent>{scenarios.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
      </Select>
      {item && (query.isError ? <p role="alert">{ko ? '흐름을 불러오지 못했습니다.' : 'Could not load this flow.'}</p>
        : !data ? <p role="status">{ko ? '불러오는 중…' : 'Loading…'}</p>
        : !roots?.length ? <p className="text-sm text-muted-foreground">{ko ? '이 시나리오에는 실행 시 단말을 배정할 흐름이 없습니다.' : 'No reusable UAC or UAS flows in this scenario.'}</p>
        : data.errors.length ? <p role="alert" className="text-sm text-destructive">{data.errors[0].message}</p>
        : roots.map(root => <Button key={root.id} size="custom" className="grid min-w-0 justify-stretch gap-1 p-3 text-left whitespace-normal" variant="outline" onClick={() => { onAdd(data, root); setOpen(false); }}>
          <span>{String(root.data.poolRole).toUpperCase()} · {String(root.data.label || data.name)}</span>
          <span className="font-mono text-xs text-muted-foreground">{data.legs.find(l => l.id === root.id)?.steps.join(' → ')}</span>
        </Button>))}
    </DialogContent>
  </Dialog>;
}

export function StoredTemplateSetup({ setup, ...props }: Omit<Props, 'source' | 'restored'> & { setup: FlowSetup }) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const { loadScenario } = useScenarioApi();
  const loaded = useQuery({
    queryKey: ['desk', 'stored-flow', setup],
    gcTime: 0,
    queryFn: async () => {
      const sources = await Promise.all(setup.sources.map(async source => {
        const raw = source.flow ? JSON.stringify(source.flow) : (await loadScenario(source.id)).flow_data;
        const { flow, errors } = prepareScenario(raw, props.profiles, messages);
        if (errors.length) throw new Error(errors[0].message);
        return { id: source.id, name: source.name, flow, legs: describeScenario(raw, props.profiles, locale) };
      }));
      const groups = setup.groups.map(({ role, ...g }) => {
        const root = sources.find(s => s.id === g.scenarioId)?.flow.nodes.find(n => n.id === g.rootId);
        if (!root || !isRoleTemplate(root.type, root.data) || root.data.poolRole !== role) throw new Error(g.label);
        return { ...g, group: { ...g.group, authPassword: '' } };
      });
      return { sources, groups };
    },
  });
  if (loaded.isError) return <p role="alert" className="operator-panel p-4 text-sm text-destructive">{ko ? '연결된 원본 흐름을 불러올 수 없습니다. 시나리오와 역할을 확인하세요.' : 'Original flow unavailable. Check its scenario and role.'}</p>;
  if (!loaded.data) return <p role="status">{ko ? '시험 구성 불러오는 중…' : 'Loading configuration…'}</p>;
  return <TemplateSetup {...props} source={loaded.data.sources[0]} restored={loaded.data} />;
}

export function TemplateSetup({ source, scenarios, profiles, onReview, onSave, restored, testName }: Props) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const available = profiles.filter(profile => profile.host.trim() && isSingleRegistration(profile.registrationPolicy));
  const profileId = available.length === 1 ? available[0].id : '';
  const [sources, setSources] = useState(() => new Map((restored?.sources ?? [source]).map(s => [s.id, s])));
  const [groups, setGroups] = useState(() => restored?.groups ?? source.flow.nodes.filter(n => isRoleTemplate(n.type, n.data)).map(root => bindingFor(source, root, profileId)));
  const runName = testName || source.name;
  const summary = useMemo(() => summarizeGroups(groups.map(binding => ({
    group: binding.group, load: binding.load,
    holdSeconds: sources.get(binding.scenarioId)?.legs.find(leg => leg.id === binding.rootId)?.holdSeconds,
  }))), [groups, sources]);
  const [error, setError] = useState('');
  const graphs = useMemo(() => new Map(Array.from(sources, ([id, template]) => [id, template.flow])), [sources]);
  function change(next: RoleBinding[]) {
    setGroups(next);
    setError('');
  }
  function prepare(save = false) {
    try {
      const bound = materialize(groups.map(binding => {
        const group = asRange(binding.group);
        return { ...binding, group, load: assignedLoad(binding, groupSize(group)) };
      }), graphs, profiles, locale);
      const { poolRole, pbxConnection, sipHeaders, audioSource } = messages;
      const errors = validateScenario(bound.nodes, bound.edges, { poolRole, pbxInstances: profiles, pbxConnection, sipHeaders, audioSource });
      if (errors.length) return setError(errors[0].message);
      const flow = withRecording(bound, undefined);
      if (save) onSave?.(packFlow(runName, groups, Array.from(sources.values())));
      else onReview({ name: runName, flow, checks: ['REGISTER=200', ...defaultCallExpectations(flow.nodes).split('\n')] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }
  return <div className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="min-w-0 text-lg font-semibold tracking-tight wrap-anywhere">{runName}</h2>
      <div className="flex gap-2">
        {!restored && <Button asChild size="sm" variant="ghost"><Link to="/flow/$id" params={{ id: source.id }} search={{ name: source.name }}><Pencil />{ko ? '흐름 편집' : 'Edit flow'}</Link></Button>}
        {onSave && <Button type="button" size="sm" variant="outline" onClick={() => prepare(true)}><Save />{ko ? '구성 저장' : 'Save configuration'}</Button>}
        <AddFlow scenarios={scenarios} profiles={profiles} onAdd={(next, root) => {
          if (!sources.has(next.id)) setSources(new Map(sources).set(next.id, next));
          change([...groups, bindingFor(next, root, profileId)]);
        }} />
      </div>
    </div>
    <div className="operator-panel grid grid-cols-2 gap-y-3 py-4 tabular-nums @min-[56rem]/desk:grid-cols-4">
      {[
        [ko ? '등록 단말' : 'Registrations', `${summary.dns.toLocaleString(locale)} DN`],
        [ko ? '시작 발신 속도' : 'Initial rate', summary.cps ? `${summary.cps.toLocaleString(locale)} CPS` : '—'],
        [ko ? '최대 동시 통화' : 'Peak concurrency', summary.concurrency ? summary.concurrency.toLocaleString(locale) : '—'],
        [ko ? '발신 시도 한도' : 'Attempt limit', summary.total ? summary.total.toLocaleString(locale) : '—'],
      ].map(([label, value]) => <div key={label} className="min-w-0 px-4 even:border-l @min-[56rem]/desk:not-first:border-l">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="mt-1 text-xl font-semibold tracking-tight">{value}</div>
      </div>)}
      {summary.seconds !== undefined && <div className="col-span-full border-t px-4 pt-3 text-xs text-muted-foreground">
        {ko ? `발신 그룹 예상 ${summary.seconds < 60 ? `${summary.seconds}초` : `약 ${Math.ceil(summary.seconds / 60)}분`} · 통화 유지 시간 포함, 등록·응답 대기 제외`
          : `Estimated caller duration: ${summary.seconds}s including hold time, excluding registration and answer delay`}
      </div>}
    </div>
    {!available.length && <Button asChild variant="outline" className="justify-start text-[var(--accent-text)]"><SettingsLink section="pbx"><Network />{ko ? '먼저 PBX를 등록하세요' : 'Add a PBX first'}</SettingsLink></Button>}
    {groups.map((group, i) => <Assignment key={group.id} source={sources.get(group.scenarioId)!} binding={group} profiles={available}
      update={next => change(groups.map(g => g.id === group.id ? next : g))}
      duplicate={() => {
        const next = groups.slice();
        next.splice(i + 1, 0, { ...group, id: crypto.randomUUID(), label: `${group.label} ${groups.length + 1}`, group: blank() });
        change(next);
      }}
      remove={groups.length > 1 ? () => change(groups.filter(g => g.id !== group.id)) : undefined} />)}
    <form id="bind-roles" onSubmit={event => { event.preventDefault(); prepare(); }}>
      {error && <p role="alert" tabIndex={-1} ref={node => { node?.focus(); }} className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
    </form>
  </div>;
}
