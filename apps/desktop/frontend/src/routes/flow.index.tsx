import { Link, createFileRoute } from '@tanstack/react-router';
import { SettingsLink } from '@/features/settings/components/settings-link';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { RefreshCw, Settings2 } from 'lucide-react';
import { RecentTests, verdictOf, verdictTiles } from '@/features/dashboard/recent-tests';
import { useEffect, useMemo, useState } from 'react';
import { formatMessage } from '@/lib/i18n/messages';
import { Button } from '@/components/ui/button';
import { ScenarioTree } from '@/features/scenario/components/scenario-tree';
import { RunLogSidebar } from '@/features/logs/components/run-log-sidebar';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { useWorkspacePanelActions } from '@/layouts/store/workspace-panel-store';
import { ListRecentTestRuns } from '../../bindings/teleflow/apps/desktop/app';
import type { RecentRun } from '../../bindings/teleflow/internal/app/execution/testhistory/models';

const tabStyle = 'h-8 gap-2 text-[13px]';

type Verdict = (typeof verdictTiles)[number]['key'];
type DashboardData = { status: 'loading' | 'error' } | { status: 'ready'; runs: RecentRun[] };

type LibraryView = 'scenarios' | 'results' | 'logs';

export function FlowEmptyShell({ view = 'scenarios', onView }: { view?: LibraryView; onView?: (view: LibraryView) => void } = {}) {
  const { resetForFlowRoot } = useWorkspacePanelActions();
  const { locale, messages } = useI18n();
  const copy = messages.flowHome;
  const [data, setData] = useState<DashboardData>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState<Verdict | 'all'>('all');
  const refresh = () => setReload((value) => value + 1);

  useEffect(() => {
    resetForFlowRoot();
  }, [resetForFlowRoot]);

  useEffect(() => {
    let active = true;
    setData({ status: 'loading' });
    void ListRecentTestRuns().then((runs) => {
      if (active) setData({ status: 'ready', runs });
    }).catch(() => {
      if (active) setData({ status: 'error' });
    });
    return () => { active = false; };
  }, [reload]);

  const runs = data.status === 'ready' ? data.runs : undefined;
  const { counts, latest } = useMemo(() => {
    const counts = { passed: 0, failed: 0, stopped: 0 };
    const latest = new Map<string, RecentRun>();
    for (const run of runs ?? []) {
      counts[verdictOf(run)]++;
      if (!latest.has(run.scenarioId)) latest.set(run.scenarioId, run);
    }
    return { counts, latest };
  }, [runs]);
  const visibleRuns = filter === 'all' ? runs : runs?.filter((run) => verdictOf(run) === filter);
  const statuses = messages.scenarioTest;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  function recentLink(id: string, detailed = false) {
    const run = latest.get(id);
    if (!run) return null;
    const status = verdictOf(run);
    const { icon: Icon, tone } = verdictTiles.find(({ key }) => key === status)!;
    const label = formatMessage(copy.latest, {
      name: run.scenarioName, verdict: statuses[status], id: run.id, date: date.format(run.finishedAt),
    });
    return (
      <Link to="/flow/$id" params={{ id }} search={{ name: run.scenarioName, testRun: run.id }}
        title={label} aria-label={label}
        className={cn('inline-flex min-h-6 items-center gap-1.5 rounded-full border bg-card px-2 text-xs font-medium tabular-nums underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring', tone)}>
        <Icon aria-hidden="true" className="size-3.5" />
        {statuses[status]} #{run.id}
        {detailed && <span className="text-muted-foreground">{date.format(run.finishedAt)}{run.asr != null ? ` · ASR ${number.format(run.asr)}%` : ''}</span>}
      </Link>
    );
  }

  return (
    <Tabs value={view} onValueChange={(value) => onView?.(value === 'results' ? 'results' : 'logs')}
      className="scenario-surface @container/dashboard flex h-full min-h-0 flex-col">
      <div className="mx-auto w-full max-w-[1440px] shrink-0 px-4 @min-[45rem]/dashboard:px-7">
        <header className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-4 pb-2">
          <h1 className="text-xl font-semibold tracking-tight">{view === 'scenarios' ? copy.scenarios : messages.runLogs.title}</h1>
          {view !== 'scenarios' && <TabsList aria-label={messages.runLogs.title} className="border bg-muted/70">
            <TabsTrigger value="logs" className={tabStyle}>{messages.runLogs.runs}</TabsTrigger>
            <TabsTrigger value="results" aria-label={copy.dashboardTitle} className={tabStyle}>
              {copy.dashboardTitle}
              {counts.failed > 0 && (
                <span className="text-xs font-medium text-destructive tabular-nums">
                  {formatMessage(copy.failures, { count: counts.failed })}
                </span>
              )}
            </TabsTrigger>
          </TabsList>}
          {view === 'scenarios' && <Button asChild size="sm" variant="ghost" className="ml-auto">
            <SettingsLink section="pbx"><Settings2 aria-hidden />{copy.pbxSettings}</SettingsLink>
          </Button>}
        </header>
      </div>
      <div hidden={view !== 'scenarios'} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto h-full min-h-[31rem] max-w-[1440px] px-4 pt-2 pb-4 @min-[45rem]/dashboard:px-7">
          <ScenarioTree
            welcome={runs !== undefined && !counts.passed}
            onScenarioChanged={refresh}
            library
            renderRecent={(scenario, detailed) => recentLink(scenario.id, detailed)}
          />
        </div>
      </div>
      <TabsContent value="logs" className="flex-1 px-4 pt-2 pb-4 @min-[45rem]/dashboard:px-7">
        <div className="operator-panel mx-auto h-full max-w-[1384px] overflow-hidden"><RunLogSidebar /></div>
      </TabsContent>
      <TabsContent value="results" className="flex-1 overflow-y-auto">
        <div className="operator-panel mx-auto mt-2 max-w-[1384px] px-4 pb-4">
          <div className="flex flex-wrap items-center gap-1 border-b border-border py-3" role="group" aria-label={copy.summaryLabel}>
            {verdictTiles.map(({ key, icon: Icon, tone }) => (
              <Button variant="ghost" size="custom" key={key} type="button" aria-pressed={filter === key} disabled={!runs?.length}
                onClick={() => setFilter((current) => current === key ? 'all' : key)}
                className="inline-flex h-8 items-center gap-2 rounded-sm px-2.5 text-[13px] enabled:cursor-pointer enabled:hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60 aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-[var(--accent-text)]">
                <Icon aria-hidden="true" className={cn('size-4', tone)} />
                {copy[key]}
                <span className="font-semibold tabular-nums">{runs ? number.format(counts[key]) : '—'}</span>
              </Button>
            ))}
          </div>

          <section aria-labelledby="recent-tests-title" aria-busy={data.status === 'loading'}>
            <div className="flex flex-wrap items-center justify-between gap-2 py-4">
              <div>
                <h2 id="recent-tests-title" className="text-base font-semibold">{copy.recentTests}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">{copy.recentScope}</p>
              </div>
              <div className="flex items-center gap-1">
                {filter !== 'all' && <Button type="button" size="sm" variant="outline" onClick={() => setFilter('all')}>{copy.showAll}</Button>}
                <Button type="button" size="icon-sm" variant="ghost" aria-label={copy.refresh} title={copy.refresh} disabled={data.status === 'loading'}
                  onClick={refresh}><RefreshCw aria-hidden="true" /></Button>
              </div>
            </div>
            {data.status === 'error' ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-4">
                <p role="alert" className="text-sm text-destructive">{copy.loadError}</p>
                <Button type="button" size="sm" variant="outline" onClick={refresh}>{statuses.historyRetry}</Button>
              </div>
            ) : data.status === 'loading' ? (
              <p role="status" className="border-t border-border py-4 text-sm text-muted-foreground">{statuses.historyLoading}</p>
            ) : !visibleRuns?.length ? (
              <div className="border-t border-border py-4 text-sm">
                <p>{filter === 'all' ? copy.emptyTitle : copy.emptyFilter}</p>
                {filter === 'all' && <>
                  <p className="mt-1 text-muted-foreground">{copy.emptyHint}</p>
                  <Button asChild variant="outline" size="sm" className="mt-3">
                    <SettingsLink section="pbx"><Settings2 aria-hidden />{copy.pbxSettings}</SettingsLink>
                  </Button>
                </>}
              </div>
            ) : (
              <RecentTests runs={visibleRuns} labelledBy="recent-tests-title" />
            )}
          </section>
        </div>
      </TabsContent>
    </Tabs>
  );
}

function ScenarioLibrary() {
  const { view } = Route.useSearch();
  const navigate = Route.useNavigate();
  return <FlowEmptyShell view={view ?? 'scenarios'} onView={(next) => {
    void navigate({ search: next === 'scenarios' ? {} : { view: next } });
  }} />;
}

export const Route = createFileRoute('/flow/')({
  validateSearch: (search): { view?: 'results' | 'logs' } => search.view === 'results' || search.view === 'logs' ? { view: search.view } : {},
  component: ScenarioLibrary,
});
