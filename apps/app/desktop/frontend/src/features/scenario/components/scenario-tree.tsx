import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { useNavigate } from '@tanstack/react-router';
import { prepareScenario } from '../builder/lib/prepare-scenario';
import { isRoleTemplate } from '../builder/types/scenario';
import { useOptionalFlowEditorContext } from '../builder/store/flow-editor-context';
import { ArrowUpDown, Ellipsis, History, Loader2, Pencil, Play, Plus, Search, Square, Star, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { showTextInputModal } from '@/components/modal/text-input-modal';
import { showCreateScenarioModal } from './create-scenario-modal';
import { ScenarioSuiteActions } from './scenario-suite-actions';
import { FirstCallGuide } from './first-call-guide';
import { ScenarioInspector } from './scenario-inspector';
import { ScenarioHistoryDialog } from './scenario-history-dialog';
import { useBuiltInChecks } from '@/features/execution/hooks/use-built-in-checks';
import { useScenarioApi, type ScenarioListItem } from '../hooks/use-scenario-api';
import { usePersistFlowSession } from '../hooks/use-persist-flow-session';
import { useEngineApi } from '@/features/execution/hooks/use-engine-api';
import { useEngineRunningSync } from '@/features/execution/hooks/use-engine-running-sync';
import { forgetRegisterScenario } from '@/features/register-profiles/overlay-store';
import {
    useExecutionActiveScenarioId,
    useExecutionActions,
    useExecutionStatus,
} from '@/features/execution/store/execution-store';
import { useScenarioActions, useScenarioSaveStatusMap } from '../store/scenario-store';
import { useCurrentFlowScenario } from '../hooks/use-current-flow-scenario';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useFavoriteScenarioIds, useWorkspacePanelActions, useWorkspaceLastOpenedScenarioId } from '@/layouts/store/workspace-panel-store';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { CreateScenarioFromTemplate } from '../../../../bindings/teleflow/apps/app/desktop/app';

type ScenarioSortMode =
  | 'name-asc'
  | 'name-desc'
  | 'updated-desc'
  | 'updated-asc'
  | 'created-desc'
  | 'created-asc';

const DEFAULT_SCENARIO_SORT_MODE: ScenarioSortMode = 'updated-desc';

const libraryScopes = ['all', 'favorites', 'mine', 'examples'] as const;

export function ScenarioTree({ onScenarioChanged, library = false, renderRecent, welcome = false }: {
  renderRecent?: (scenario: ScenarioListItem, detailed?: boolean) => React.ReactNode;
  welcome?: boolean;
  onScenarioChanged?: () => void;
  library?: boolean;
}) {
  const api = useScenarioApi();
  const navigate = useNavigate();
  const persistFlowSession = usePersistFlowSession();
  const editor = useOptionalFlowEditorContext();
  const pbxInstances = usePbxInstances();
  const { locale, messages } = useI18n();
  const copy = messages.scenarioTree;
  const moreLabel = locale === 'ko' ? '추가 작업' : 'More actions';
  const builtInChecks = useBuiltInChecks();
  const { startScenario, stopScenario } = useEngineApi();
  const scenariosQuery = useQuery({
    queryKey: ['scenarios'],
    queryFn: () => api.listScenarios(),
    placeholderData: keepPreviousData,
  }, queryClient);
  const scenarios = scenariosQuery.data ?? [];
  const loading = scenariosQuery.isPending;
  const [sortMode, setSortMode] = useState<ScenarioSortMode>(DEFAULT_SCENARIO_SORT_MODE);
  const [search, setSearch] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [historyItem, setHistoryItem] = useState<ScenarioListItem>();
  const rows = useRef<HTMLUListElement>(null);
  const [scope, setScope] = useState<(typeof libraryScopes)[number]>('all');
  const favorites = useFavoriteScenarioIds();
  const favoriteIds = useMemo(() => new Set(favorites), [favorites]);
  const { scenarioId: currentScenarioId } = useCurrentFlowScenario();
  useEngineRunningSync(currentScenarioId);
  const saveStatusByScenarioId = useScenarioSaveStatusMap();
  const lastOpenedScenarioId = useWorkspaceLastOpenedScenarioId();
  const { clearScenarioSession } = useScenarioActions();
  const { setLastOpenedScenario, showExecutionTimeline, setScenarioFavorite } = useWorkspacePanelActions();
  const executionStatus = useExecutionStatus();
  const activeExecutionScenarioId = useExecutionActiveScenarioId();
  const { reset, syncEngineRunningState } = useExecutionActions();

  const loadScenarios = () => queryClient.invalidateQueries({ queryKey: ['scenarios'] });

  const navigateToScenario = async (scenario: Pick<ScenarioListItem, 'id' | 'name'>, testWorkspace = false) => {
    setLastOpenedScenario(scenario.id, scenario.name);
    await navigate({
      to: '/flow/$id',
      params: { id: scenario.id },
      search: { name: scenario.name, ...(testWorkspace && { testWorkspace: true }) },
    });
  };

  const handleNewScenario = async () => {
    try {
      const result = await showCreateScenarioModal(copy.createModal);
      if (!result || !(await persistFlowSession())) {
        return;
      }

      const newScenario = result.kind === 'empty'
        ? await api.createScenario(result.name)
        : { id: await CreateScenarioFromTemplate(result), name: result.name };
      await loadScenarios();
      await navigateToScenario(newScenario);
    } catch (error) {
      toast.error(formatCopy(copy.errors.createFailed, { error: String(error) }));
    }
  };

  const handleLoadScenario = async (scenario: ScenarioListItem, testWorkspace = false) => {
    if (!library && scenario.id === currentScenarioId) {
      return;
    }

    try {
      const didPersist = await persistFlowSession();
      if (!didPersist) {
        return;
      }

      await navigateToScenario(scenario, testWorkspace);
    } catch (error) {
      toast.error(formatCopy(copy.errors.loadFailed, { error: String(error) }));
    }
  };

  const handleRename = async (scenario: ScenarioListItem) => {
    const newName = await showTextInputModal({
      title: copy.renameModal.title,
      description: copy.renameModal.description,
      defaultValue: scenario.name,
      confirmLabel: copy.renameModal.confirmLabel,
    });
    if (!newName) {
      return;
    }

    try {
      await api.renameScenario(scenario.id, newName);
      onScenarioChanged?.();
      await loadScenarios();

      if (currentScenarioId === scenario.id) {
        setLastOpenedScenario(scenario.id, newName);
        await navigate({
          to: '/flow/$id',
          params: { id: scenario.id },
          search: { name: newName },
          replace: true,
        });
      } else if (lastOpenedScenarioId === scenario.id) {
        setLastOpenedScenario(scenario.id, newName);
      }
    } catch (error) {
      toast.error(formatCopy(copy.errors.renameFailed, { error: String(error) }));
    }
  };

  const handleDelete = async (scenario: ScenarioListItem) => {
    const shouldDelete = await showConfirmModal(
      formatCopy(copy.deleteConfirm, { name: scenario.name })
    );
    if (!shouldDelete) {
      return;
    }

    try {
      await api.deleteScenario(scenario.id);
      forgetRegisterScenario(scenario.id);
      if (favoriteIds.has(scenario.id)) setScenarioFavorite(scenario.id, false);
      onScenarioChanged?.();
      clearScenarioSession(scenario.id);

      if (currentScenarioId === scenario.id) {
        if (lastOpenedScenarioId === scenario.id) {
          setLastOpenedScenario(null, null);
        }
        await navigate({ to: '/flow' });
      } else if (lastOpenedScenarioId === scenario.id) {
        setLastOpenedScenario(null, null);
      }

      await loadScenarios();
    } catch (error) {
      toast.error(formatCopy(copy.errors.deleteFailed, { error: String(error) }));
    }
  };

  const handleRunScenario = async (scenario: ScenarioListItem) => {
    const isRunningThisScenario =
      executionStatus === 'running' && activeExecutionScenarioId === scenario.id;

    try {
      if (isRunningThisScenario) {
        await stopScenario();
        syncEngineRunningState(false, null, undefined, {
          recordLastResult: false,
          clearInspection: true,
        });
        return;
      }

      const bind = () => navigate({ to: '/flow/soak', search: { scenarioId: scenario.id } });
      const needsOperator = (node: { data: Record<string, unknown> }) => node.data.poolRole === 'uas' || node.data.startPaused === true;
      if (scenario.id === currentScenarioId) {
        const didPersist = await persistFlowSession({ force: true, validate: true });
        if (!didPersist) {
          return;
        }
        if (editor?.nodes.some(n => isRoleTemplate(n.type, n.data))) return await bind();
        if (editor?.nodes.some(needsOperator)) return await navigateToScenario(scenario, true);
      } else {
        const didPersist = await persistFlowSession();
        if (!didPersist) {
          return;
        }

        const targetScenario = await api.loadScenario(scenario.id);
        const prepared = prepareScenario(targetScenario.flow_data, pbxInstances, messages);
        if (prepared.flow.nodes.some(n => isRoleTemplate(n.type, n.data))) return await bind();
        if (prepared.errors.length > 0) {
          toast.error(copy.errors.requiredFieldsMissing, {
            description: prepared.errors[0].message,
          });
          return;
        }
        await api.saveScenario(scenario.id, JSON.stringify(prepared.flow));
        if (prepared.flow.nodes.some(needsOperator)) return await navigateToScenario(scenario, true);
      }

      showExecutionTimeline();
      reset({ clearInspection: false });
      await startScenario(scenario.id);
    } catch (error) {
      toast.error(
        formatCopy(isRunningThisScenario ? copy.errors.stopFailed : copy.errors.runFailed, {
          error: String(error),
        })
      );
    }
  };

  const sortedScenarios = useMemo(() => sortScenarios(scenarios, sortMode), [scenarios, sortMode]);
  const query = search.trim().toLowerCase();
  const visibleScenarios = useMemo(() => {
    if (!query && scope === 'all') return sortedScenarios;
    return sortedScenarios.filter(({ id, name }) => {
      if (query && !name.toLowerCase().includes(query)) return false;
      if (scope === 'favorites') return favoriteIds.has(id);
      if (scope === 'examples') return builtInChecks?.has(id);
      if (scope === 'mine') return !builtInChecks?.has(id);
      return true;
    });
  }, [query, scope, sortedScenarios, favoriteIds, builtInChecks]);
  const preview = previewId === null ? undefined : visibleScenarios.find(item => item.id === previewId);
  const historyBusy = historyItem && ((saveStatusByScenarioId[historyItem.id] ?? 'saved') !== 'saved' ||
    (historyItem.id === currentScenarioId && editor?.loadedScenarioId !== historyItem.id));
  useEffect(() => {
    if (previewId !== null && !preview) setPreviewId(null);
  }, [previewId, preview]);

  function focusRow(index: number) {
    const button = rows.current?.children[index]?.querySelector<HTMLButtonElement>('[data-scenario-row]');
    button?.focus({ preventScroll: true });
    button?.scrollIntoView?.({ block: 'nearest' });
  }

  function closePreview() {
    setPreviewId(null);
    focusRow(visibleScenarios.findIndex(item => item.id === previewId));
  }

  function rowKey(event: KeyboardEvent<HTMLButtonElement>, index: number, item: ScenarioListItem) {
    if (!library || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.max(0, Math.min(visibleScenarios.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      setPreviewId(visibleScenarios[next].id);
      focusRow(next);
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (event.key === 'Enter') void handleLoadScenario(item);
      else setPreviewId(item.id === previewId ? null : item.id);
    }
  }

  const updatedFormat = useMemo(() => library ? new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }) : null, [library, locale]);
  const scenarioSortOptions = getScenarioSortOptions(copy.sortOptions);
  const activeSortLabel = getScenarioSortLabel(sortMode, scenarioSortOptions);
  const starter = library ? scenarios.find(({ id }) => id === 'builtin-check-call-audio') : undefined;
  const starterRules = starter && builtInChecks?.get(starter.id);
  const sortControl = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant={library ? 'outline' : 'ghost'} size="icon-sm"
          title={formatCopy(copy.sortTitle, { mode: activeSortLabel })} aria-label={copy.sortLabel}
          className={sortMode === DEFAULT_SCENARIO_SORT_MODE ? 'text-muted-foreground' : 'bg-accent text-[var(--accent-text)]'}>
          <ArrowUpDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44 rounded-md p-1">
        <DropdownMenuRadioGroup value={sortMode} onValueChange={(value) => setSortMode(value as ScenarioSortMode)}>
          {scenarioSortOptions.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>{option.label}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const suite = (
    <ScenarioSuiteActions
      scenarios={sortedScenarios}
      builtInChecks={builtInChecks}
      loading={loading}
      engineRunning={executionStatus === 'running'}
      onFinished={onScenarioChanged}
    />
  );

  return (
    <div className={cn('@container/scenarios flex h-full min-h-0 min-w-0 flex-col text-card-foreground', !library && 'bg-card')}
      onKeyDown={event => {
        if (preview && event.key === 'Escape' && !event.defaultPrevented && event.target instanceof Element && event.currentTarget.contains(event.target)) {
          event.preventDefault();
          closePreview();
        }
      }}>
      <header className={cn('flex shrink-0 flex-wrap items-center gap-2', library ? 'scenario-glass mb-4 gap-y-3 rounded-2xl p-3.5' : 'border-b px-2.5 py-2', library && !welcome && 'scenario-filters')}>
        <h2 className={cn('mr-auto flex min-w-0 items-center gap-2 font-semibold', library ? 'text-base' : 'flex-1 pl-0.5 text-sm')}>
          <span className="truncate">{copy.suite.savedScenarios}</span>
          {!loading && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">{visibleScenarios.length}</span>}
        </h2>
        {starter && starterRules && (
          <FirstCallGuide
            scenario={starter}
            rules={starterRules}
            featured={welcome}
            busy={executionStatus === 'running' || loading}
            onFinished={onScenarioChanged}
          />
        )}
        {library && suite}
        <div className="flex items-center gap-1">
          {!library && sortControl}
          <Button
            className={library ? 'text-[13px]' : 'text-[var(--accent-text)] hover:bg-accent'}
            type="button"
            variant={library ? 'default' : 'ghost'}
            size={library ? 'sm' : 'icon-sm'}
            title={copy.createLabel}
            aria-label={copy.createLabel}
            onClick={handleNewScenario}
          >
            <Plus aria-hidden="true" />
            {library && copy.createLabel}
          </Button>
        </div>
        {library ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label={copy.filter} className="flex flex-wrap items-center gap-0.5 rounded-lg bg-muted/80 p-0.5">
              {libraryScopes.map((key) => (
                <Button key={key} type="button" variant="ghost" size="custom" aria-pressed={scope === key}
                  disabled={(key === 'examples' || key === 'mine') && !builtInChecks}
                  onClick={() => setScope(key)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-muted-foreground enabled:cursor-pointer enabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-sm">
                  {key === 'favorites' && <Star aria-hidden="true" className="size-3.5" />}
                  {copy.scopes[key]}
                </Button>
              ))}
            </div>
            <div className="flex w-full items-center gap-2 @min-[48rem]/scenarios:w-auto">
              <div className="relative min-w-0 flex-1 @min-[48rem]/scenarios:w-56">
                <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input className="h-8 rounded-lg bg-card/75 pl-8 text-sm shadow-none" type="search"
                  placeholder={copy.search} aria-label={copy.search} value={search} onChange={(event) => setSearch(event.target.value)} />
              </div>
              {sortControl}
            </div>
          </div>
        ) : (
          <>
            <Input type="search" className="h-8 rounded-lg" aria-label={copy.search} placeholder={copy.search} value={search} onChange={event => setSearch(event.target.value)} />
            <div className="flex w-full flex-wrap items-center gap-1 [&>button]:grow [&>button]:gap-1 [&>button]:px-1.5">
              {suite}
            </div>
          </>
        )}
      </header>

      <div className={cn('grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-3',
        preview && !loading && 'grid-rows-[minmax(7rem,2fr)_minmax(14rem,3fr)] @min-[54rem]/scenarios:grid-cols-[minmax(0,1fr)_minmax(22rem,32%)] @min-[54rem]/scenarios:grid-rows-[minmax(0,1fr)]')}>
      <div className="@container/rows min-h-0 min-w-0 overflow-y-auto" aria-busy={loading}>
        {loading || visibleScenarios.length === 0 ? (
          <div role="status" className={cn('py-4 text-[13px] text-muted-foreground', library ? 'border-t border-border' : 'px-3')}>
            <p>{loading ? copy.loading : scenarios.length === 0 ? copy.emptyState
              : scope === 'favorites' && !query ? copy.emptyFavorites : copy.noMatches}</p>
            {!loading && scenarios.length > 0 && (
              <Button type="button" size="sm" variant="link" onClick={() => { setSearch(''); setScope('all'); }}>
                {copy.resetFilters}
              </Button>
            )}
          </div>
        ) : (
          <ul ref={rows}
            className={cn('divide-y divide-border', library && 'overflow-hidden rounded-2xl border bg-card/90')}
            aria-label={copy.suite.savedScenarios}
          >
            {visibleScenarios.map((scenario, index) => {
              const isActive = currentScenarioId === scenario.id;
              const selected = scenario.id === previewId;
              const starred = favoriteIds.has(scenario.id);
              const starLabel = library ? formatCopy(copy.favorite, { name: scenario.name }) : undefined;
              const isRunning = executionStatus === 'running' && activeExecutionScenarioId === scenario.id;
              const runLabel = isRunning ? copy.actions.stop : copy.actions.run;
              const saveStatus = saveStatusByScenarioId[scenario.id] ?? 'saved';
              const saveLabel = copy.saveStatuses[saveStatus];
              const detailsId = `scenario-${scenario.id}-details`;
              const updatedAt = scenario.updated_at || scenario.created_at;
              const timestamp = library ? Date.parse(updatedAt) : NaN;
              const date = Number.isFinite(timestamp) ? updatedFormat?.format(timestamp) : null;

              return (
                <li
                  key={scenario.id}
                  className={cn(
                    'relative flex min-w-0 transition-colors',
                    library && 'items-center gap-1 px-2 @min-[40rem]/rows:gap-3 @min-[40rem]/rows:px-3',
                    selected ? 'operator-selection' : isActive ? 'bg-accent' : 'hover:bg-muted/60 focus-within:bg-muted/60',
                  )}
                >
                  {library && (
                    <Button type="button" variant="ghost" size="icon-sm" title={starLabel} aria-label={starLabel}
                      aria-pressed={starred} onClick={() => setScenarioFavorite(scenario.id, !starred)}
                      className="shrink-0 rounded-full text-muted-foreground hover:text-[var(--accent-text)] aria-pressed:text-[var(--accent-text)]">
                      <Star aria-hidden="true" className={cn('size-4', starred && 'fill-current')} />
                    </Button>
                  )}
                  <Button
                    className="flex min-w-0 flex-1 cursor-pointer flex-col overflow-hidden rounded-none text-left font-normal whitespace-normal hover:bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring dark:hover:bg-transparent"
                    type="button"
                    variant="ghost"
                    size="custom"
                    aria-label={scenario.name}
                    aria-describedby={isRunning ? `${detailsId}-running ${detailsId}` : detailsId}
                    aria-current={isActive ? 'true' : undefined}
                    title={isActive ? copy.currentScenario : undefined}
                    data-scenario-row
                    aria-expanded={library ? selected : undefined}
                    aria-controls={selected ? 'scenario-inspector' : undefined}
                    aria-keyshortcuts={library ? 'ArrowUp ArrowDown Space Enter Escape' : undefined}
                    onKeyDown={event => rowKey(event, index, scenario)}
                    onClick={() => library ? setPreviewId(scenario.id) : void handleLoadScenario(scenario)}
                    onDoubleClick={library ? () => void handleLoadScenario(scenario) : undefined}
                  >
                    <span className={cn('flex w-full flex-1 flex-col justify-center gap-0.5 py-2.5 pr-1',
                      library ? 'min-h-13 @min-[40rem]/rows:flex-row @min-[40rem]/rows:items-center @min-[40rem]/rows:gap-4' : 'pl-3')}>
                      <span className={cn('flex min-w-0 items-start gap-x-2', library ? 'w-full flex-1' : 'flex-col')}>
                        <span
                          className={cn(
                            'line-clamp-2 min-w-0 wrap-anywhere',
                            library ? 'flex-1 text-sm font-semibold' : 'text-[13px] leading-5',
                            (isActive || selected) && 'font-semibold text-[var(--accent-text)]',
                          )}
                          title={scenario.name}
                        >
                          {scenario.name}
                        </span>
                        {isRunning && (
                          <span id={`${detailsId}-running`} className="shrink-0 text-xs leading-5 font-medium text-[var(--flow-active-text)]">
                            {copy.suite.states.running}
                          </span>
                        )}
                      </span>
                      <span
                        id={detailsId}
                        hidden={!library && saveStatus === 'saved'}
                        className={cn('text-xs text-muted-foreground tabular-nums', library && 'flex flex-wrap items-center gap-x-2 @min-[40rem]/rows:justify-end')}
                      >
                        <span
                          className={cn(
                            date && saveStatus === 'saved' ? 'sr-only' : 'inline-flex items-center gap-1',
                            saveStatus === 'modified' && 'text-destructive',
                            saveStatus === 'saving' && 'text-[var(--accent-text)]',
                          )}
                          data-save-status={saveStatus}
                          title={formatCopy(copy.saveStatus, { status: saveLabel })}
                        >
                          {saveStatus === 'saving' && <Loader2 aria-hidden="true" className="size-3 motion-safe:animate-spin" />}
                          <span className="first-letter:uppercase">{saveLabel}</span>
                        </span>
                        {date && (
                          <time dateTime={updatedAt} aria-label={formatCopy(copy.updatedAt, { date })}>
                            {date}
                          </time>
                        )}
                      </span>
                    </span>
                  </Button>

                  {renderRecent && <div className="shrink-0 text-center @min-[40rem]/rows:w-28">{renderRecent(scenario)}</div>}
                  <div className="mr-1.5 flex shrink-0 items-center gap-1 text-muted-foreground">
                    <Button
                      className={isRunning ? 'bg-destructive/10 text-destructive hover:bg-destructive/15' : 'bg-accent text-[var(--accent-text)] hover:bg-primary/15'}
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      title={runLabel}
                      aria-label={`${runLabel}: ${scenario.name}`}
                      disabled={executionStatus === 'running' && !isRunning}
                      onClick={() => void handleRunScenario(scenario)}
                    >
                      {isRunning ? <Square aria-hidden="true" className="fill-current" /> : <Play aria-hidden="true" className="size-3.5" />}
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-xs" title={moreLabel} aria-label={`${moreLabel}: ${scenario.name}`}><Ellipsis /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="scenario-glass min-w-36 rounded-xl">
                        <DropdownMenuItem onSelect={() => setHistoryItem(scenario)}><History />{locale === 'ko' ? '버전 기록' : 'Version history'}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void handleRename(scenario)}><Pencil />{copy.actions.rename}</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onSelect={() => void handleDelete(scenario)}><Trash2 />{copy.actions.delete}</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {preview && !loading && <ScenarioInspector key={preview.id} scenario={preview} recent={renderRecent?.(preview, true)}
        running={executionStatus === 'running' && activeExecutionScenarioId === preview.id}
        busy={executionStatus === 'running'} onClose={closePreview}
        onHistory={() => setHistoryItem(preview)}
        onEdit={() => void handleLoadScenario(preview)} onTest={() => void handleLoadScenario(preview, true)}
        onRun={() => void handleRunScenario(preview)} />}
      </div>
      {historyItem && <ScenarioHistoryDialog key={historyItem.id} scenario={historyItem}
        blocked={executionStatus === 'running' ? 'running' : historyBusy ? 'saving' : undefined}
        onClose={() => {
          setHistoryItem(undefined);
          focusRow(visibleScenarios.findIndex(item => item.id === historyItem.id));
        }}
        onRestored={json => {
          if (editor?.loadedScenarioId === historyItem.id) editor.actions.loadFromJSON(json);
          setHistoryItem(undefined);
          onScenarioChanged?.();
          void loadScenarios();
        }}
      />}
    </div>
  );
}

function getScenarioSortOptions(labels: Record<'nameAsc' | 'nameDesc' | 'updatedDesc' | 'updatedAsc' | 'createdDesc' | 'createdAsc', string>) {
  return [
    { value: 'name-asc' as const, label: labels.nameAsc },
    { value: 'name-desc' as const, label: labels.nameDesc },
    { value: 'updated-desc' as const, label: labels.updatedDesc },
    { value: 'updated-asc' as const, label: labels.updatedAsc },
    { value: 'created-desc' as const, label: labels.createdDesc },
    { value: 'created-asc' as const, label: labels.createdAsc },
  ] satisfies Array<{ value: ScenarioSortMode; label: string }>;
}

function getScenarioSortLabel(
  sortMode: ScenarioSortMode,
  options: Array<{ value: ScenarioSortMode; label: string }>
) {
  return options.find((option) => option.value === sortMode)?.label ?? options[2]?.label ?? '';
}

function formatCopy(template: string, values: Record<string, string>) {
  return Object.entries(values).reduce(
    (message, [key, value]) => message.replaceAll(`{${key}}`, value),
    template
  );
}

function sortScenarios(scenarios: ScenarioListItem[], sortMode: ScenarioSortMode) {
  const items = [...scenarios];

  switch (sortMode) {
    case 'name-asc':
      return items.sort(compareScenarioNames);
    case 'name-desc':
      return items.sort((left, right) => compareScenarioNames(right, left));
    case 'updated-asc':
      return items.sort((left, right) => compareScenarioTimestamps(left, right, 'updated'));
    case 'created-desc':
      return items.sort((left, right) => compareScenarioTimestamps(right, left, 'created'));
    case 'created-asc':
      return items.sort((left, right) => compareScenarioTimestamps(left, right, 'created'));
    case 'updated-desc':
    default:
      return items.sort((left, right) => compareScenarioTimestamps(right, left, 'updated'));
  }
}

function compareScenarioNames(left: ScenarioListItem, right: ScenarioListItem) {
  return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
}

function compareScenarioTimestamps(
  left: ScenarioListItem,
  right: ScenarioListItem,
  field: 'updated' | 'created'
) {
  const timeDelta = getScenarioSortTimestamp(left, field) - getScenarioSortTimestamp(right, field);
  if (timeDelta !== 0) {
    return timeDelta;
  }

  return compareScenarioNames(left, right);
}

function getScenarioSortTimestamp(scenario: ScenarioListItem, field: 'updated' | 'created') {
  const source = field === 'updated' ? scenario.updated_at || scenario.created_at : scenario.created_at;
  const timestamp = Date.parse(source);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}
