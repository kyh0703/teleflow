import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Loader2, Pencil, Play, Plus, Square, Trash2 } from 'lucide-react';
import { showConfirmModal } from '@/components/modal/confirm-modal';
import { useScenarioApi, type ScenarioListItem } from '../hooks/use-scenario-api';
import { useEngineApi } from '@/features/execution/hooks/use-engine-api';
import {
  useExecutionActiveScenarioId,
  useExecutionActions,
  useExecutionStatus,
} from '@/features/execution/store/execution-store';
import { useScenarioActions, useScenarioIsDirty } from '../store/scenario-store';
import { useCurrentFlowScenario } from '../hooks/use-current-flow-scenario';
import { useWorkspacePanelActions, useWorkspaceLastOpenedScenarioId } from '@/layouts/store/workspace-panel-store';

export function ScenarioTree() {
  const api = useScenarioApi();
  const navigate = useNavigate();
  const { startScenario, stopScenario } = useEngineApi();
  const [scenarios, setScenarios] = useState<ScenarioListItem[]>([]);
  const [loading, setLoading] = useState(false);

  const { scenarioId: currentScenarioId } = useCurrentFlowScenario();
  const isDirty = useScenarioIsDirty();
  const lastOpenedScenarioId = useWorkspaceLastOpenedScenarioId();
  const { resetScenarioSession } = useScenarioActions();
  const { setLastOpenedScenario, setLeftPanel } = useWorkspacePanelActions();
  const executionStatus = useExecutionStatus();
  const activeExecutionScenarioId = useExecutionActiveScenarioId();
  const { reset } = useExecutionActions();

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
    resetScenarioSession();
    setLastOpenedScenario(scenario.id, scenario.name);
    setLeftPanel('scenario');
    await navigate({
      to: '/flow/$id',
      params: { id: scenario.id },
      search: { name: scenario.name },
    });
  };

  const handleNewScenario = async () => {
    const name = window.prompt('Enter scenario name:');
    if (!name || name.trim() === '') {
      return;
    }

    try {
      const newScenario = await api.createScenario(name.trim());
      await loadScenarios();
      await navigateToScenario(newScenario);
    } catch (error) {
      alert('Failed to create scenario: ' + error);
    }
  };

  const handleLoadScenario = async (scenario: ScenarioListItem) => {
    if (isDirty) {
      const shouldDiscard = await showConfirmModal(
        '저장되지 않은 변경사항이 있습니다.\n변경사항을 저장하지 않고 이동하면 현재 작업이 사라집니다.'
      );
      if (!shouldDiscard) {
        return;
      }
    }

    try {
      await navigateToScenario(scenario);
    } catch (error) {
      alert('Failed to load scenario: ' + error);
    }
  };

  const handleRename = async (scenario: ScenarioListItem, event: React.MouseEvent) => {
    event.stopPropagation();
    const newName = window.prompt('Enter new name:', scenario.name);
    if (!newName || newName.trim() === '') {
      return;
    }

    const trimmedName = newName.trim();

    try {
      await api.renameScenario(scenario.id, trimmedName);
      await loadScenarios();

      if (currentScenarioId === scenario.id) {
        setLastOpenedScenario(scenario.id, trimmedName);
        await navigate({
          to: '/flow/$id',
          params: { id: scenario.id },
          search: { name: trimmedName },
          replace: true,
        });
      } else if (lastOpenedScenarioId === scenario.id) {
        setLastOpenedScenario(scenario.id, trimmedName);
      }
    } catch (error) {
      alert('Failed to rename scenario: ' + error);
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

      if (currentScenarioId === scenario.id) {
        resetScenarioSession();
        if (lastOpenedScenarioId === scenario.id) {
          setLastOpenedScenario(null, null);
        }
        await navigate({ to: '/flow' });
      } else if (lastOpenedScenarioId === scenario.id) {
        setLastOpenedScenario(null, null);
      }

      await loadScenarios();
    } catch (error) {
      alert('Failed to delete scenario: ' + error);
    }
  };

  const handleRunScenario = async (scenario: ScenarioListItem, event: React.MouseEvent) => {
    event.stopPropagation();

    const isRunningThisScenario =
      executionStatus === 'running' && activeExecutionScenarioId === scenario.id;

    try {
      if (isRunningThisScenario) {
        await stopScenario();
        return;
      }

      reset();
      await startScenario(scenario.id);
    } catch (error) {
      alert(
        `${isRunningThisScenario ? 'Failed to stop scenario' : 'Failed to run scenario'}: ${String(error)}`
      );
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border p-2">
        <button
          onClick={handleNewScenario}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-[13px] text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <Plus size={14} />
          New Scenario
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="p-2 text-xs text-muted-foreground">Loading...</div>
        ) : scenarios.length === 0 ? (
          <div className="p-2 text-xs text-muted-foreground">No scenarios yet</div>
        ) : (
          <div className="flex flex-col">
            {scenarios.map((scenario) => {
              const isActive = currentScenarioId === scenario.id;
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
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {isActive ? (
                        <div className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-primary" />
                      ) : null}
                      <span className="truncate text-[13px]" title={scenario.name}>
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
