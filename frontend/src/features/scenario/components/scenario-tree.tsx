import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowUpDown, ChevronRight, Loader2, Pencil, Play, Square, SquarePen, Trash2 } from 'lucide-react';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { showTextInputModal } from '@/components/modal/text-input-modal';
import { useScenarioApi, type ScenarioListItem } from '../hooks/use-scenario-api';
import { usePersistFlowSession } from '../hooks/use-persist-flow-session';
import { useEngineApi } from '@/features/execution/hooks/use-engine-api';
import { useEngineRunningSync } from '@/features/execution/hooks/use-engine-running-sync';
import {
  useExecutionActiveScenarioId,
  useExecutionActions,
  useExecutionStatus,
} from '@/features/execution/store/execution-store';
import {
  useScenarioActions,
  useScenarioSaveStatusMap,
  type ScenarioSaveStatus,
} from '../store/scenario-store';
import { useCurrentFlowScenario } from '../hooks/use-current-flow-scenario';
import { useWorkspacePanelActions, useWorkspaceLastOpenedScenarioId } from '@/layouts/store/workspace-panel-store';
import { toast } from 'sonner';

type ScenarioSortMode = 'recent' | 'name';

export function ScenarioTree() {
  const api = useScenarioApi();
  const navigate = useNavigate();
  const persistFlowSession = usePersistFlowSession();
  const { startScenario, stopScenario } = useEngineApi();
  const [scenarios, setScenarios] = useState<ScenarioListItem[]>([]);
  const [sortMode, setSortMode] = useState<ScenarioSortMode>('recent');
  const [loading, setLoading] = useState(false);

  const { scenarioId: currentScenarioId } = useCurrentFlowScenario();
  useEngineRunningSync(currentScenarioId);
  const saveStatusByScenarioId = useScenarioSaveStatusMap();
  const lastOpenedScenarioId = useWorkspaceLastOpenedScenarioId();
  const { clearScenarioSession } = useScenarioActions();
  const { setLastOpenedScenario, setLeftPanel, showExecutionLog } = useWorkspacePanelActions();
  const executionStatus = useExecutionStatus();
  const activeExecutionScenarioId = useExecutionActiveScenarioId();
  const { reset, syncEngineRunningState } = useExecutionActions();

  const loadScenarios = async () => {
    try {
      setLoading(true);
      const list = await api.listScenarios();
      setScenarios(list ?? []);
    } catch (error) {
      console.error('Failed to load scenarios:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadScenarios();
  }, []);

  const navigateToScenario = async (scenario: Pick<ScenarioListItem, 'id' | 'name'>) => {
    setLastOpenedScenario(scenario.id, scenario.name);
    setLeftPanel('scenario');
    await navigate({
      to: '/flow/$id',
      params: { id: scenario.id },
      search: { name: scenario.name },
    });
  };

  const handleNewScenario = async () => {
    const name = await showTextInputModal({
      title: 'Create Scenario',
      description: '새 시나리오 이름을 입력하세요.',
      placeholder: 'Scenario name',
      confirmLabel: 'Create',
    });
    if (!name) {
      return;
    }

    try {
      const didPersist = await persistFlowSession();
      if (!didPersist) {
        return;
      }

      const newScenario = await api.createScenario(name);
      await loadScenarios();
      await navigateToScenario(newScenario);
    } catch (error) {
      toast.error('Failed to create scenario: ' + String(error));
    }
  };

  const handleLoadScenario = async (scenario: ScenarioListItem) => {
    if (scenario.id === currentScenarioId) {
      return;
    }

    try {
      const didPersist = await persistFlowSession();
      if (!didPersist) {
        return;
      }

      await navigateToScenario(scenario);
    } catch (error) {
      toast.error('Failed to load scenario: ' + String(error));
    }
  };

  const handleRename = async (scenario: ScenarioListItem, event: React.MouseEvent) => {
    event.stopPropagation();
    const newName = await showTextInputModal({
      title: 'Rename Scenario',
      description: '시나리오 이름을 수정하세요.',
      defaultValue: scenario.name,
      confirmLabel: 'Rename',
    });
    if (!newName) {
      return;
    }

    try {
      await api.renameScenario(scenario.id, newName);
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
      toast.error('Failed to rename scenario: ' + String(error));
    }
  };

  const handleDelete = async (scenario: ScenarioListItem, event: React.MouseEvent) => {
    event.stopPropagation();
    const shouldDelete = await showConfirmModal(
      `"${scenario.name}" 시나리오를 삭제할까요?\n이 작업은 되돌릴 수 없습니다.`
    );
    if (!shouldDelete) {
      return;
    }

    try {
      await api.deleteScenario(scenario.id);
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
      toast.error('Failed to delete scenario: ' + String(error));
    }
  };

  const handleRunScenario = async (scenario: ScenarioListItem, event: React.MouseEvent) => {
    event.stopPropagation();

    const isRunningThisScenario =
      executionStatus === 'running' && activeExecutionScenarioId === scenario.id;

    try {
      if (isRunningThisScenario) {
        await stopScenario();
        syncEngineRunningState(false, null);
        return;
      }

      const didPersist = await persistFlowSession();
      if (!didPersist) {
        return;
      }

      showExecutionLog();
      reset();
      await startScenario(scenario.id);
    } catch (error) {
      toast.error(
        `${isRunningThisScenario ? 'Failed to stop scenario' : 'Failed to run scenario'}: ${String(error)}`
      );
    }
  };

  const sortedScenarios = sortScenarios(scenarios, sortMode);

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-2 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleNewScenario}
            className={cnScenarioToolbarButton()}
            title="New scenario"
            aria-label="New scenario"
          >
            <SquarePen size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              setSortMode((current) => (current === 'recent' ? 'name' : 'recent'));
            }}
            className={cnScenarioToolbarButton(sortMode !== 'recent')}
            title={getScenarioSortTitle(sortMode)}
            aria-label={getScenarioSortAriaLabel(sortMode)}
            aria-pressed={sortMode !== 'recent'}
          >
            <ArrowUpDown size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="p-2 text-xs text-muted-foreground">Loading...</div>
        ) : scenarios.length === 0 ? (
          <div className="p-2 text-xs text-muted-foreground">No scenarios yet</div>
        ) : (
          <div className="flex flex-col">
            {sortedScenarios.map((scenario) => {
              const isActive = currentScenarioId === scenario.id;
              const saveStatus = saveStatusByScenarioId[scenario.id] ?? 'saved';
              const isRunningThisScenario =
                executionStatus === 'running' && activeExecutionScenarioId === scenario.id;
              const isAnotherScenarioRunning =
                executionStatus === 'running' && activeExecutionScenarioId !== scenario.id;

              return (
                <div
                  key={scenario.id}
                  onClick={() => {
                    void handleLoadScenario(scenario);
                  }}
                  className={cnScenarioRow(isActive)}
                  aria-current={isActive ? 'true' : undefined}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {isActive ? (
                        <span
                          className="flex h-3 w-3 flex-shrink-0 items-center justify-center text-primary"
                          aria-label="Current scenario"
                          title="Current scenario"
                        >
                          <ChevronRight size={10} strokeWidth={2.4} aria-hidden="true" />
                        </span>
                      ) : null}
                      <span
                        aria-label={`Save status: ${getScenarioSaveStatusLabel(saveStatus)}`}
                        title={`Save status: ${getScenarioSaveStatusLabel(saveStatus)}`}
                        className={cnScenarioSaveStatusDot(saveStatus)}
                        data-save-status={saveStatus}
                      />
                      <span
                        className={isActive ? 'truncate text-[13px] font-medium' : 'truncate text-[13px]'}
                        title={scenario.name}
                      >
                        {scenario.name}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    <button
                      onClick={(e) => {
                        void handleRunScenario(scenario, e);
                      }}
                      className="rounded p-1 hover:bg-background disabled:cursor-not-allowed disabled:opacity-40"
                      title={isRunningThisScenario ? 'Stop scenario' : 'Run scenario'}
                      disabled={isAnotherScenarioRunning}
                    >
                      {isRunningThisScenario ? (
                        <Square size={12} className="text-red-600" />
                      ) : executionStatus === 'running' ? (
                        <Loader2 size={12} className="animate-spin text-muted-foreground" />
                      ) : (
                        <Play size={12} className="text-emerald-600" />
                      )}
                    </button>
                    <button
                      onClick={(e) => {
                        void handleRename(scenario, e);
                      }}
                      className="rounded p-1 hover:bg-background"
                      title="Rename"
                    >
                      <Pencil size={12} className="text-muted-foreground" />
                    </button>
                    <button
                      onClick={(e) => {
                        void handleDelete(scenario, e);
                      }}
                      className="rounded p-1 hover:bg-background"
                      title="Delete"
                    >
                      <Trash2 size={12} className="text-destructive" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function cnScenarioRow(isActive: boolean) {
  return [
    'group flex cursor-pointer items-center justify-between px-2 py-1.5',
    'border-b border-border last:border-b-0',
    'hover:bg-accent transition-colors',
    isActive ? 'bg-accent' : '',
  ].join(' ');
}

function cnScenarioToolbarButton(isActive = false) {
  return [
    'flex h-8 w-8 items-center justify-center rounded-md border border-border transition-colors',
    isActive
      ? 'bg-muted text-foreground shadow-sm'
      : 'bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
  ].join(' ');
}

function cnScenarioSaveStatusDot(saveStatus: ScenarioSaveStatus) {
  if (saveStatus === 'modified') {
    return 'h-1.5 w-1.5 flex-shrink-0 rounded-full bg-rose-500';
  }

  if (saveStatus === 'saving') {
    return 'h-1.5 w-1.5 flex-shrink-0 rounded-full bg-amber-500 animate-pulse';
  }

  return 'h-1.5 w-1.5 flex-shrink-0 rounded-full bg-emerald-500';
}

function getScenarioSaveStatusLabel(saveStatus: ScenarioSaveStatus) {
  if (saveStatus === 'modified') {
    return 'unsaved changes';
  }

  if (saveStatus === 'saving') {
    return 'saving';
  }

  return 'saved';
}

function sortScenarios(scenarios: ScenarioListItem[], sortMode: ScenarioSortMode) {
  const items = [...scenarios];

  if (sortMode === 'name') {
    return items.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }));
  }

  return items.sort((left, right) => {
    const timeDelta = getScenarioSortTimestamp(right) - getScenarioSortTimestamp(left);
    if (timeDelta !== 0) {
      return timeDelta;
    }

    return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
  });
}

function getScenarioSortTimestamp(scenario: ScenarioListItem) {
  const timestamp = Date.parse(scenario.updated_at || scenario.created_at);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function getScenarioSortTitle(sortMode: ScenarioSortMode) {
  if (sortMode === 'name') {
    return 'Sort: name';
  }

  return 'Sort: recent first';
}

function getScenarioSortAriaLabel(sortMode: ScenarioSortMode) {
  if (sortMode === 'name') {
    return 'Sort scenarios. Current order: name';
  }

  return 'Sort scenarios. Current order: recent first';
}
