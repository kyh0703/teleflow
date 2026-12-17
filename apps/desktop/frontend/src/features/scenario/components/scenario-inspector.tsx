import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronRight, FlaskConical, History, Network, Pencil, Phone, Play, RefreshCw, Route, Square, X } from 'lucide-react';
import queryClient from '@/lib/query-client';
import { useI18n } from '@/lib/i18n/provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useScenarioApi, type ScenarioListItem } from '../hooks/use-scenario-api';
import { describeScenario } from './scenario-outline';

interface InspectorProps {
  scenario: ScenarioListItem;
  recent?: ReactNode;
  running: boolean;
  busy: boolean;
  onClose: () => void;
  onHistory: () => void;
  onEdit: () => void;
  onRun: () => void;
  onTest: () => void;
}

type Leg = ReturnType<typeof describeScenario>[number];

export function RouteSummary({ leg }: { leg: Leg }) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  return <section className="grid min-w-0 gap-3 text-xs">
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant="secondary">{leg.template ? (ko ? '동작 흐름' : 'Call flow') : leg.type}</Badge>
      {leg.registered && <Badge variant="outline">REGISTER</Badge>}
      {(leg.dialed || leg.template) && <Badge className="ml-auto font-mono" variant="outline">{leg.inbound ? (ko ? 'UAS · 착신' : 'UAS · Inbound') : (ko ? 'UAC · 발신' : 'UAC · Outbound')}</Badge>}
    </div>
    {leg.dialed && !leg.template && <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-1 rounded-xl border bg-card/80 px-2 py-3 text-center font-mono text-[13px] font-semibold">
      <div className="grid min-w-0 justify-items-center gap-1 break-all text-[var(--flow-phone-ink)]"><Phone className="size-4" aria-hidden />{leg.origin}</div>
      <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />
      <div className="grid min-w-0 justify-items-center gap-1"><Network className="size-4" aria-hidden />{leg.via}</div>
      <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />
      <div className="grid min-w-0 justify-items-center gap-1 break-all text-[var(--flow-command-ink)]"><Phone className="size-4" aria-hidden />{leg.destination}</div>
    </div>}
    {leg.steps.length ? <ol className="flex flex-wrap items-center gap-y-1.5 text-[12px] font-medium">
      {leg.steps.map((step, index) => <li key={index} className="flex items-center">
        {index > 0 && <ChevronRight className="mx-0.5 size-3 text-muted-foreground" aria-hidden />}
        <span className="rounded-md bg-accent/75 px-1.5 py-1 text-[var(--accent-text)]">{step}</span>
      </li>)}
    </ol> : <p className="text-muted-foreground">{ko ? '연결된 동작 없음' : 'No steps connected'}</p>}
    {leg.branches.map((branch, i) => <p className="text-[var(--flow-event-ink)]" key={i}>{ko ? '실패 시' : 'On failure'} · {branch}</p>)}
    <dl className="divide-y divide-border/60">
      {leg.facts.map(([key, value], index) => <div key={index} className="flex items-baseline justify-between gap-3 py-1.5 leading-5">
        <dt className="shrink-0 text-muted-foreground">{key}</dt><dd className="min-w-0 text-right font-medium wrap-anywhere tabular-nums">{value}</dd>
      </div>)}
    </dl>
  </section>;
}

export function ScenarioInspector({ scenario, running, busy, recent, onClose, onHistory, onEdit, onTest, onRun }: InspectorProps) {
  const { locale, messages } = useI18n();
  const ko = locale === 'ko';
  const { loadScenario } = useScenarioApi();
  const profiles = usePbxInstances();
  const query = useQuery({
    queryKey: ['scenario-outline', scenario.id, scenario.updated_at, locale],
    gcTime: 0,
    queryFn: async () => {
      const saved = await loadScenario(scenario.id);
      if (saved.id !== scenario.id) throw new Error('Scenario changed');
      return describeScenario(saved.flow_data, profiles, locale);
    },
  }, queryClient);
  const close = ko ? '미리보기 닫기' : 'Close preview';
  const legs = query.data;
  const empty = !legs?.some(leg => leg.steps.length);
  return <aside id="scenario-inspector" aria-label={ko ? '시나리오 미리보기' : 'Scenario preview'}
    className="scenario-glass flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl text-card-foreground">
    <header className="flex shrink-0 items-start gap-2 border-b px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[var(--accent-text)]"><Route aria-hidden className="size-3.5" />{ko ? '예상 흐름 · 실행 전' : 'Planned flow · not a trace'}</p>
        <h3 className="line-clamp-2 text-sm font-semibold wrap-anywhere" title={scenario.name}>{scenario.name}</h3>
        <Button size="xs" variant="link" className="mt-1 px-0 has-[>svg]:px-0" onClick={onHistory}>
          <History aria-hidden />{ko ? '버전 기록' : 'Version history'}
        </Button>
      </div>
      <Button variant="ghost" size="icon-sm" title={`${close} (Esc)`} aria-label={close} onClick={onClose}><X /></Button>
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4" aria-busy={query.isPending}>
      {query.isPending ? <p className="py-5 text-sm text-muted-foreground" role="status">{messages.scenarioTree.loading}</p>
        : query.isError ? <div role="alert" className="space-y-2 py-4 text-sm">
          <p>{ko ? '시나리오를 읽을 수 없습니다. 노드 연결과 PBX 설정을 확인하세요.' : 'Unable to preview. Check the node connections and PBX settings.'}</p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}><RefreshCw />{ko ? '다시 시도' : 'Retry'}</Button>
        </div> : <div className="divide-y [&>section]:py-4">
          {legs?.map((leg, index) => <RouteSummary key={`${leg.id}-${index}`} leg={leg} />)}
          {!legs?.length && <p className="py-5 text-sm text-muted-foreground">{ko ? '시작 단말을 추가해 주세요.' : 'Add a starting endpoint to this flow.'}</p>}
        </div>}
      <section className="space-y-2 border-t py-3 text-xs">
        <h4 className="font-semibold">{ko ? '최근 실제 시험' : 'Last recorded test'}</h4>
        {recent ?? <p className="text-muted-foreground">{ko ? '최근 결과 없음' : 'No recent result'}</p>}
      </section>
    </div>
    <footer className="flex shrink-0 flex-wrap gap-1.5 border-t bg-card/60 p-2.5">
      <Button size="sm" variant="outline" onClick={onEdit}><Pencil />{ko ? '편집' : 'Edit'}</Button>
      {!legs?.some(leg => leg.template) && <Button size="sm" variant="outline" onClick={onTest}><FlaskConical />{messages.scenarioTest.title}</Button>}
      <Button size="sm" className="ml-auto" variant={running ? 'destructive' : 'default'} disabled={!running && (busy || empty || query.isError)} onClick={onRun}>
        {running ? <Square /> : <Play />}{running ? messages.canvasToolbar.stop : legs?.some(leg => leg.template) ? (ko ? '단말 배정' : 'Assign lines') : messages.canvasToolbar.run}
      </Button>
    </footer>
  </aside>;
}
