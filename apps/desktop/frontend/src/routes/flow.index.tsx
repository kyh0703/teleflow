import { Link, createFileRoute } from '@tanstack/react-router';
import { Activity, ArrowUpRight, Bell, CircleCheck, CirclePause, CircleX, RefreshCw, Settings2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ScenarioTree } from '@/features/scenario/components/scenario-tree';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout';
import { useWorkspacePanelActions } from '@/layouts/store/workspace-panel-store';
import { ListRecentTestRuns } from '../../bindings/teleflow/apps/desktop/app';
import type { RecentRun } from '../../bindings/teleflow/internal/app/execution/testhistory/models';

const verdictTiles = [
  { key: 'passed', icon: CircleCheck, tone: 'text-emerald-700 dark:text-emerald-300', surface: 'bg-emerald-600/10 dark:bg-emerald-400/10' },
  { key: 'failed', icon: CircleX, tone: 'text-destructive', surface: 'bg-destructive/10' },
  { key: 'stopped', icon: CirclePause, tone: 'text-muted-foreground', surface: 'bg-muted' },
] as const;

type Verdict = (typeof verdictTiles)[number]['key'];
type DashboardData = { status: 'loading' | 'error' } | { status: 'ready'; runs: RecentRun[] };

function verdictOf(run: RecentRun): Verdict {
  return run.execution === 'stopped' ? 'stopped' : run.passed ? 'passed' : 'failed';
}

export function FlowEmptyShell() {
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
  const counts = { passed: 0, failed: 0, stopped: 0 };
  for (const run of runs ?? []) counts[verdictOf(run)]++;
  const visibleRuns = filter === 'all' ? runs : runs?.filter((run) => verdictOf(run) === filter);
  const statuses = messages.scenarioTest;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const reading = (value: number | null | undefined, unit = '') => value == null ? '—' : `${number.format(value)}${unit}`;

  return (
    <div className="flex h-full min-h-0 bg-background">
      <aside aria-label={copy.scenario} className="w-[min(27vw,var(--scenario-sidebar-width))] shrink-0 border-r border-border"
        style={{ '--scenario-sidebar-width': FLOW_WORKSPACE_SIDEBAR_WIDTH } as React.CSSProperties}>
        <ScenarioTree onScenarioChanged={refresh} />
      </aside>
      <section aria-labelledby="dashboard-title" className="@container/dashboard min-h-0 min-w-0 flex-1 overflow-auto bg-muted/35">
        <div className="mx-auto grid max-w-6xl gap-5 px-4 py-6 @min-[45rem]/dashboard:px-8 @min-[45rem]/dashboard:py-8">
          <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
            <div>
              <p className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wider text-[var(--accent-text)] uppercase">
                <Activity aria-hidden="true" className="size-4" /> TELEFLOW / {copy.workspace}
              </p>
              <h1 id="dashboard-title" className="text-2xl font-semibold tracking-tight @min-[45rem]/dashboard:text-3xl">{copy.dashboardTitle}</h1>
              <p className="mt-1.5 text-sm text-muted-foreground">{copy.dashboardDescription}</p>
            </div>
            <div className="flex gap-1.5">
              <Link to="/flow/notices" className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
                <Bell aria-hidden="true" className="size-3.5" /> {copy.noticesTitle}
              </Link>
              <Link to="/settings/sip" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium hover:bg-muted">
                <Settings2 aria-hidden="true" className="size-3.5" /> {copy.pbxSettings}
              </Link>
            </div>
          </header>

          <div className="grid grid-cols-1 gap-2.5 @min-[31rem]/dashboard:grid-cols-3" aria-label={copy.summaryLabel}>
            {verdictTiles.map(({ key, icon: Icon, tone, surface }) => (
              <button key={key} type="button" aria-pressed={filter === key} disabled={!runs?.length}
                onClick={() => setFilter((current) => current === key ? 'all' : key)}
                className={cn('flex min-w-0 items-center gap-3 rounded-lg border bg-card px-3 py-2.5 text-left transition-colors @min-[31rem]/dashboard:px-4 @min-[31rem]/dashboard:py-4',
                  filter === key ? 'border-primary/55 ring-1 ring-primary/20' : 'border-border enabled:hover:bg-muted/50')}>
                <span className={cn('grid size-9 shrink-0 place-items-center rounded-md', surface, tone)}><Icon aria-hidden="true" className="size-4.5" /></span>
                <span className="min-w-0">
                  <span className="block text-xs text-muted-foreground">{copy[key]}</span>
                  <span className="block text-xl leading-tight font-semibold tabular-nums">{runs ? number.format(counts[key]) : '—'}</span>
                </span>
              </button>
            ))}
          </div>

          <section aria-labelledby="recent-tests-title" aria-busy={data.status === 'loading'} className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5">
              <div>
                <h2 id="recent-tests-title" className="text-sm font-semibold">{copy.recentTests}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">{copy.recentScope}</p>
              </div>
              <div className="flex items-center gap-1">
                {filter !== 'all' && <Button type="button" size="sm" variant="outline" onClick={() => setFilter('all')}>{copy.showAll}</Button>}
                <Button type="button" size="icon-sm" variant="ghost" aria-label={copy.refresh} title={copy.refresh} disabled={data.status === 'loading'}
                  onClick={refresh}><RefreshCw aria-hidden="true" /></Button>
              </div>
            </div>
            {data.status === 'error' ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-4">
                <p role="alert" className="text-sm text-destructive">{copy.loadError}</p>
                <Button type="button" size="sm" variant="outline" onClick={refresh}>{statuses.historyRetry}</Button>
              </div>
            ) : data.status === 'loading' ? (
              <p role="status" className="border-t border-border p-4 text-sm text-muted-foreground">{statuses.historyLoading}</p>
            ) : !visibleRuns?.length ? (
              <div className="flex items-start gap-3 border-t border-border p-5">
                <Activity aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">{filter === 'all' ? copy.emptyTitle : copy.emptyFilter}</p>
                  {filter === 'all' && <p className="mt-1 text-sm text-muted-foreground">{copy.emptyHint}</p>}
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto border-t border-border">
                <table aria-labelledby="recent-tests-title" className="w-full min-w-[22rem] text-left text-sm tabular-nums">
                  <thead className="bg-muted/50 text-xs text-muted-foreground [&_th]:px-4 [&_th]:py-2">
                    <tr><th scope="col">{copy.scenario}</th><th scope="col">{copy.verdict}</th>
                      <th scope="col" className="hidden @min-[38rem]/dashboard:table-cell">ASR</th><th scope="col">p95</th>
                      <th scope="col" className="hidden @min-[44rem]/dashboard:table-cell" title={statuses.mos}>{copy.mos}</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border [&_td]:px-4 [&_td]:py-2.5">
                    {visibleRuns.map((run) => {
                      const status = verdictOf(run);
                      const tile = verdictTiles.find(({ key }) => key === status)!;
                      return (
                        <tr key={run.id} className="hover:bg-muted/25">
                          <th scope="row" className="min-w-0 px-4 py-2.5 font-medium">
                            <Link to="/flow/$id" params={{ id: run.scenarioId }} search={{ name: run.scenarioName, testRun: run.id }}
                              className="group inline-flex max-w-full items-center gap-1 text-foreground hover:text-[var(--accent-text)]">
                              <span className="break-words">{run.scenarioName}</span><ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-hover:text-current" />
                            </Link>
                            <div className="mt-0.5 text-xs font-normal text-muted-foreground">#{run.id} · <time dateTime={new Date(run.finishedAt).toISOString()}>{date.format(run.finishedAt)}</time></div>
                          </th>
                          <td><span className={cn('rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap', tile.tone, tile.surface)}>{statuses[status]}</span></td>
                          <td className="hidden whitespace-nowrap @min-[38rem]/dashboard:table-cell">{reading(run.asr, '%')}</td>
                          <td className="whitespace-nowrap">{reading(run.p95, ' ms')}</td>
                          <td className="hidden @min-[44rem]/dashboard:table-cell">{reading(run.mos)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </section>
    </div>
  );
}

export const Route = createFileRoute('/flow/')({ component: FlowEmptyShell });
