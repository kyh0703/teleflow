import { Link } from '@tanstack/react-router';
import { SettingsLink } from '@/features/settings/components/settings-link';
import { Activity, ArrowRight, Bell, ChevronRight, CircleAlert, History, PhoneCall, Star } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { OperatorOverview } from '@/features/phone/operator-overview';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { useBuiltInChecks } from '@/features/execution/hooks/use-built-in-checks';
import { useExecutionStatus } from '@/features/execution/store/execution-store';
import { FirstCallGuide } from '@/features/scenario/components/first-call-guide';
import { ScenarioSuiteActions } from '@/features/scenario/components/scenario-suite-actions';
import { type PbxInstanceSettings, usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useFavoriteScenarioIds, useWorkspaceLastOpenedScenarioId } from '@/layouts/store/workspace-panel-store';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { GetTestDashboard, ListRecentTestRuns } from '../../../bindings/teleflow/apps/desktop/app';
import { ListScenarios } from '../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding';
import type { ScenarioListItemDTO } from '../../../bindings/teleflow/internal/adapters/wails/binding/models';
import type { Dashboard } from '../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { FirstCallIntro } from './first-call-intro';
import { RecentTests, TestLogButton } from './recent-tests';
import { TestActivity, TestMetrics } from './test-activity';

const periods = [['day', 24], ['week', 168], ['month', 720]] as const;
const linkStyle = 'inline-flex min-h-6 items-center rounded-sm text-[13px] font-medium text-[var(--accent-text)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring';
const rowStyle = 'flex min-h-10 min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring';
const sectionHeader = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2.5';
const split = '@min-[54rem]/dashboard:grid-cols-[minmax(0,1fr)_minmax(19rem,34%)]';

function FailureList({ data }: { data: Dashboard }) {
  const { messages: { workspace: copy }, locale } = useI18n();
  const date = new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const hasFailures = data.failures.length > 0;
  return <section aria-label={copy.attention} className={cn('min-w-0', data.passed + data.failed > 0 && 'border-t',
    hasFailures && '@min-[54rem]/dashboard:col-start-2 @min-[54rem]/dashboard:row-span-2 @min-[54rem]/dashboard:row-start-1 @min-[54rem]/dashboard:border-t-0 @min-[54rem]/dashboard:border-l')}>
    <header className={sectionHeader}>
      <h3 className="operator-section-title" title={copy.failedScope}>{copy.attention}</h3>
      {!hasFailures && <p className="mr-auto text-[13px] text-muted-foreground">{data.passed ? copy.clean : copy.stoppedOnly}</p>}
      {data.passed + data.failed > 0 && <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        {copy.problems}<span className={cn('font-semibold tabular-nums', data.sipProblems ? 'text-destructive' : 'text-foreground')}>{data.sipProblems}</span>
      </span>}
    </header>
    {hasFailures && <ul className="mx-2 divide-y divide-border border-t">
      {data.failures.map((run) => <li key={run.id} className="flex items-center gap-1">
        <Link to="/flow/$id" params={{ id: run.scenarioId }} search={{ name: run.scenarioName, testRun: run.id }}
          aria-label={formatMessage(copy.openTest, { name: run.scenarioName, id: run.id })} title={run.scenarioName}
          className={cn(rowStyle, 'flex-1')}>
          <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{run.scenarioName}</span>
            <span className="flex flex-wrap gap-x-2 text-xs tabular-nums text-muted-foreground">
              #{run.id}<time dateTime={new Date(run.finishedAt).toISOString()}>{date.format(run.finishedAt)}</time>
            </span>
          </span>
        </Link>
        <TestLogButton testRunId={run.id} />
      </li>)}
    </ul>}
  </section>;
}

function Profiles({ profiles }: { profiles: PbxInstanceSettings[] }) {
  const { messages: { workspace: copy } } = useI18n();
  return <section aria-label={copy.profiles} className="operator-panel min-w-0">
    <header className={sectionHeader}>
      <h2 className="operator-section-title">{copy.profiles} <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">{profiles.length}</span></h2>
      <SettingsLink section="pbx" className={linkStyle}>{copy.endpoints}</SettingsLink>
    </header>
    {profiles.length ? <ul className="divide-y divide-border border-t">
      {profiles.slice(0, 5).map((profile) => (
        <li key={profile.id} className="px-4 py-2">
          <div className="flex items-baseline gap-3">
            <span className="min-w-0 flex-1 text-[13px] font-medium wrap-anywhere">{profile.name}</span>
            <span className="font-mono text-xs">{profile.transport}</span>
          </div>
          <div className="font-mono text-xs leading-5 wrap-anywhere text-muted-foreground">{profile.host}:{profile.port}{profile.wsPath}</div>
        </li>
      ))}
    </ul> : <p className="border-t px-4 py-3 text-[13px] text-muted-foreground">{copy.noProfiles}</p>}
  </section>;
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { messages: { workspace: copy } } = useI18n();
  return <div role="alert" className="flex flex-wrap items-center gap-2 border-t px-4 py-3 text-[13px]">
    <span className="text-destructive">{message}</span>
    <Button type="button" size="xs" variant="outline" onClick={onRetry}>{copy.retry}</Button>
  </div>;
}

function QuickAccess({ scenarios, onRetry, children }: {
  scenarios: ScenarioListItemDTO[] | null | undefined;
  onRetry: () => void;
  children: ReactNode;
}) {
  const { messages } = useI18n();
  const copy = messages.workspace;
  const favoriteIds = useFavoriteScenarioIds();
  const lastId = useWorkspaceLastOpenedScenarioId();
  const favorites = new Set(favoriteIds);
  const rank = (id: string) => id === lastId ? 0 : favorites.has(id) ? 1 : 2;
  const priority = scenarios?.toSorted((a, b) => rank(a.id) - rank(b.id)).slice(0, 5);
  return <section className="operator-panel @container/quick min-w-0">
    <header className={sectionHeader}>
      <h2 className="operator-section-title">{copy.quick}</h2>
      {!!scenarios?.length && <span className="mr-auto text-xs tabular-nums text-muted-foreground">{formatMessage(copy.quickHint, { count: scenarios.length })}</span>}
      <Link to="/flow" className={linkStyle}>{copy.library}</Link>
    </header>
    {scenarios === undefined && <p role="status" className="border-t px-4 py-3 text-[13px] text-muted-foreground">{copy.loadingScenarios}</p>}
    {scenarios === null && <LoadError message={copy.unavailable} onRetry={onRetry} />}
    {priority?.length === 0 && <p className="border-t px-4 py-3 text-[13px] text-muted-foreground">{messages.scenarioTree.emptyState}</p>}
    {!!priority?.length && <ul className="mx-2 divide-y divide-border border-t">
      {priority.map(({ id, name }) => {
        const Icon = id === lastId ? History : favorites.has(id) ? Star : null;
        const example = Object.hasOwn(messages.scenarioTree.examples, id) ? messages.scenarioTree.examples[id as keyof typeof messages.scenarioTree.examples] : undefined;
        return <li key={id}>
          <Link to="/flow/$id" params={{ id }} search={{ name }} className={rowStyle}>
            <span className={cn('min-w-0 flex-1 wrap-anywhere', example && '@min-[38rem]/quick:grid @min-[38rem]/quick:grid-cols-[2fr_3fr] @min-[38rem]/quick:items-center @min-[38rem]/quick:gap-3')}>
              <span className="block font-medium">{name}</span>
              {example && <span className="block text-xs leading-5 text-muted-foreground">{example}</span>}
            </span>
            {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--accent-text)]" />}
            <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          </Link>
        </li>;
      })}
    </ul>}
    {children && <div className="flex flex-wrap gap-2 border-t px-4 py-2.5">{children}</div>}
  </section>;
}

function EmptyActivity({ local }: { local: boolean }) {
  const { messages: { workspace: copy } } = useI18n();
  return <section className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-3">
    <div>
      <h3 className="operator-section-title">{copy.noData}</h3>
      <p className="mt-1 text-[13px] text-muted-foreground">{local ? copy.tryLocal : copy.pickScenario}</p>
    </div>
    <Link to="/flow" className={linkStyle}>{copy.browse}</Link>
  </section>;
}

function Notices() {
  const { messages: { flowHome: { noticesTitle, noticeItems } } } = useI18n();
  return <section aria-labelledby="dashboard-notices" className="operator-panel grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 px-4">
    <h2 id="dashboard-notices" className="operator-section-title flex items-center gap-1.5">
      <Bell aria-hidden className="size-4 text-[var(--accent-text)]" />{noticesTitle}
    </h2>
    <Disclosure className="contents" title={<span className="truncate">{noticeItems[0].title}</span>}
      triggerClassName="min-w-0 py-2.5 text-[13px] text-muted-foreground hover:text-foreground" contentClassName="col-span-full">
      <ul className="divide-y border-t">
        {noticeItems.map(({ category, date, title, summary }) => <li key={title} className="space-y-1 py-2.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge variant="secondary" className="rounded-md text-[11px]">{category}</Badge>
            <h3 className="text-[13px] font-semibold wrap-anywhere">{title}</h3>
            <span className="ml-auto text-xs text-muted-foreground">{date}</span>
          </div>
          <p className="text-xs leading-5 wrap-anywhere text-muted-foreground">{summary}</p>
        </li>)}
      </ul>
    </Disclosure>
  </section>;
}

export function TestDashboard() {
  const { messages, locale } = useI18n();
  const copy = messages.workspace;
  const [hours, setHours] = useState(168);
  const list = useQuery({ queryKey: ['dashboard', 'scenarios'], queryFn: () => ListScenarios() }, queryClient);
  const scenarios = list.isError ? null : list.data;
  const profiles = usePbxInstances();
  const hasPbx = profiles.length > 0;
  const running = useExecutionStatus() === 'running';
  const checks = useBuiltInChecks();
  const starter = scenarios?.find((item) => item.id === 'builtin-check-call-audio');
  const rules = starter && checks?.get(starter.id);
  const dashboard = useQuery({
    queryKey: ['dashboard', 'tests', hours, hasPbx],
    queryFn: async () => {
      const data = await GetTestDashboard(hours);
      const firstRun = !hasPbx && !data.recent.length && !(await ListRecentTestRuns()).length;
      return { data, firstRun };
    },
  }, queryClient);
  const refresh = () => {
    void list.refetch();
    void dashboard.refetch();
  };
  const data = dashboard.data?.data;
  const hasHistory = !!data?.recent.length;
  const firstRun = dashboard.data?.firstRun ?? false;
  return <div className="operator-surface @container/dashboard h-full min-w-0 overflow-y-auto">
    <header className="operator-bar">
      <div className="mx-auto flex w-full max-w-[1360px] flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 @min-[45rem]/dashboard:px-5">
        <h1 className="mr-auto text-xl font-semibold tracking-tight">{copy.dashboard}</h1>
        {(running || hasPbx || hasHistory) && <Link to="/flow/monitor" className={cn(linkStyle, 'flex-wrap gap-1.5', running && 'rounded-md bg-accent px-2 py-1.5')}>
          <Activity aria-hidden="true" className="size-4" />
          {running && <span className="font-semibold">{copy.runActive} ·</span>}
          {copy.openMonitor}
        </Link>}
        {hasPbx && <Button asChild size="sm" variant="outline" className="h-auto min-h-8 max-w-full text-[13px] whitespace-normal">
          <SettingsLink section="pbx"><PhoneCall aria-hidden="true" />{copy.registeredCall}</SettingsLink>
        </Button>}
      </div>
    </header>
    <div className="mx-auto grid w-full max-w-[1360px] grid-cols-1 gap-3 px-3 pt-3 pb-6 @min-[45rem]/dashboard:px-5 @min-[45rem]/dashboard:pt-4">
      {hasPbx && <OperatorOverview />}
      <div className={firstRun ? 'contents' : 'operator-panel min-w-0'}>
        <div className={firstRun ? 'contents' : 'flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5'}>
          {!firstRun && <div className="mr-auto flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <h2 className="operator-section-title">{copy.scope}</h2>
            {data && <time className="text-xs tabular-nums text-muted-foreground" dateTime={new Date(data.to).toISOString()}>
              {formatMessage(copy.updated, { time: new Date(data.to).toLocaleTimeString(locale) })}
            </time>}
          </div>}
          <FirstCallIntro firstRun={firstRun}>
            {starter && rules && <FirstCallGuide scenario={starter} rules={rules} featured={false} outlined={firstRun} busy={running} onFinished={refresh} />}
          </FirstCallIntro>
          {!firstRun && <div role="group" aria-label={copy.period} className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg bg-muted p-0.5 ring-1 ring-inset ring-border">
            {periods.map(([key, value]) => <Button key={value} type="button" size="custom" variant="ghost" aria-pressed={hours === value} onClick={() => setHours(value)}
              className="h-7 cursor-pointer px-2.5 text-[13px] text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-sm">{copy[key]}</Button>)}
          </div>}
        </div>
        {dashboard.isPending && <p role="status" className="border-t px-4 py-3 text-[13px] text-muted-foreground">{copy.loading}</p>}
        {dashboard.isError && <LoadError message={copy.loadError} onRetry={() => void dashboard.refetch()} />}
        {data && !hasHistory && !firstRun && <EmptyActivity local={!hasPbx && !!rules} />}
        {data && hasHistory && <div className={cn('grid min-w-0 grid-cols-1 border-t', data.failures.length > 0 && split)}>
          {data.passed + data.failed > 0 && <TestMetrics data={data} />}
          <FailureList data={data} />
          <TestActivity key={data.to} data={data} />
        </div>}
      </div>
      <div className={hasHistory ? cn('grid min-w-0 grid-cols-1 items-start gap-3', split) : 'contents'}>
        {data && hasHistory && <section className="operator-panel min-w-0">
          <header className={sectionHeader}>
            <h2 id="dashboard-history" className="operator-section-title">{copy.latest}</h2>
            <span className="mr-auto text-xs text-muted-foreground">{copy.recentHistory}</span>
            <Link to="/flow" search={{ view: 'results' }} className={cn(linkStyle, 'gap-1')}>
              {copy.allResults}<ArrowRight aria-hidden="true" className="size-3.5 shrink-0" />
            </Link>
          </header>
          <RecentTests runs={data.recent} labelledBy="dashboard-history" />
        </section>}
        <div className={cn('grid min-w-0 grid-cols-1 items-start gap-3', !hasHistory && !firstRun && split)}>
          <QuickAccess scenarios={scenarios} onRetry={() => void list.refetch()}>
            {!!scenarios?.length && <ScenarioSuiteActions scenarios={scenarios} builtInChecks={checks} engineRunning={running} loading={false} onFinished={refresh} />}
          </QuickAccess>
          {!firstRun && <Profiles profiles={profiles} />}
        </div>
      </div>
      <Notices />
    </div>
  </div>;
}
