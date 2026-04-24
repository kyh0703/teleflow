import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { Edge, Node } from '@xyflow/react';
import { ArrowUpDown, ChevronRight, Loader2, Pencil, Play, Square, SquarePen, Trash2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import {
  usePbxInstances,
  usePbxSettingsLoaded,
  usePbxSettingsLoadError,
  type PbxInstanceSettings,
} from '@/features/settings/store/app-settings-store';
import { validateScenario, type ValidationError } from '../builder/lib/validation';
import { useWorkspacePanelActions, useWorkspaceLastOpenedScenarioId } from '@/layouts/store/workspace-panel-store';
import { toast } from 'sonner';

type ScenarioSortMode =
  | 'name-asc'
  | 'name-desc'
  | 'updated-desc'
  | 'updated-asc'
  | 'created-desc'
  | 'created-asc';

const DEFAULT_SCENARIO_SORT_MODE: ScenarioSortMode = 'updated-desc';

const SCENARIO_SORT_OPTIONS: Array<{ value: ScenarioSortMode; label: string }> = [
  { value: 'name-asc', label: 'Name (A-Z)' },
  { value: 'name-desc', label: 'Name (Z-A)' },
  { value: 'updated-desc', label: 'Updated (Newest)' },
  { value: 'updated-asc', label: 'Updated (Oldest)' },
  { value: 'created-desc', label: 'Created (Newest)' },
  { value: 'created-asc', label: 'Created (Oldest)' },
];

function getStringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isRegisterEnabled(data: Record<string, unknown>): boolean {
  return data.register !== false;
}

function resolveEffectivePbxInstance(
  data: Record<string, unknown>,
  pbxInstances: PbxInstanceSettings[]
): PbxInstanceSettings | null {
  const selectedId = getStringValue(data.pbxInstanceId) || getStringValue(data.serverId);
  const selectedInstance = selectedId
    ? pbxInstances.find((instance) => instance.id === selectedId)
    : undefined;

  if (selectedId) {
    return selectedInstance?.host.trim() ? selectedInstance : null;
  }

  const configuredInstances = pbxInstances.filter((instance) => instance.host.trim());
  return configuredInstances.length === 1 ? configuredInstances[0] : null;
}

function snapshotPbxForScenarioRun(
  flowData: string,
  pbxInstances: PbxInstanceSettings[],
  pbxSettingsLoaded: boolean
): { flowData: string; errors: ValidationError[] } {
  const parsed = JSON.parse(flowData || '{}') as { nodes?: Node[]; edges?: Edge[] };
  const nodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
  const edges = Array.isArray(parsed.edges) ? parsed.edges : [];
  const nodesWithPbxSnapshot = nodes.map((node) => {
    if (node.type !== 'sipInstance') {
      return node;
    }

    const nodeData = { ...node.data } as Record<string, unknown>;
    const pbxInstance = resolveEffectivePbxInstance(nodeData, pbxInstances);
    if (!pbxInstance) {
      return node;
    }

    return {
      ...node,
      data: {
        ...nodeData,
        ...(isRegisterEnabled(nodeData)
          ? nodeData.registerAuth
            ? {}
            : {
                authId: undefined,
                authPassword: undefined,
              }
          : {
              registerAuth: undefined,
              authId: undefined,
              authPassword: undefined,
            }),
        pbxInstanceId: pbxInstance.id,
        serverId: pbxInstance.id,
        pbxHost: pbxInstance.host.trim(),
        pbxPort: pbxInstance.port.trim(),
        pbxTransport: pbxInstance.transport,
        registerIntervalSeconds:
          Number.parseInt(pbxInstance.registerInterval || '300', 10) || 300,
      },
    };
  });
  const errors = validateScenario(nodesWithPbxSnapshot, edges, {
    pbxInstances,
    pbxSettingsLoaded,
  });

  return {
    flowData: JSON.stringify({ nodes: nodesWithPbxSnapshot, edges }),
    errors,
  };
}

export function ScenarioTree() {
  const api = useScenarioApi();
  const navigate = useNavigate();
  const persistFlowSession = usePersistFlowSession();
  const pbxInstances = usePbxInstances();
  const pbxSettingsLoaded = usePbxSettingsLoaded();
  const pbxSettingsLoadError = usePbxSettingsLoadError();
  const { startScenario, stopScenario } = useEngineApi();
  const [scenarios, setScenarios] = useState<ScenarioListItem[]>([]);
  const [sortMode, setSortMode] = useState<ScenarioSortMode>(DEFAULT_SCENARIO_SORT_MODE);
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

      if (scenario.id === currentScenarioId) {
        const didPersist = await persistFlowSession({ force: true, validate: true });
        if (!didPersist) {
          return;
        }
      } else {
        if (!pbxSettingsLoaded) {
          toast.error(
            pbxSettingsLoadError
              ? `PBX settings failed to load: ${pbxSettingsLoadError}`
              : 'PBX settings are still loading'
          );
          return;
        }

        const didPersist = await persistFlowSession();
        if (!didPersist) {
          return;
        }

        const targetScenario = await api.loadScenario(scenario.id);
        const prepared = snapshotPbxForScenarioRun(
          targetScenario.flow_data,
          pbxInstances,
          pbxSettingsLoaded
        );
        if (prepared.errors.length > 0) {
          toast.error('Required fields missing', {
            description: prepared.errors[0].message,
          });
          return;
        }
        await api.saveScenario(scenario.id, prepared.flowData);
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
  const activeSortLabel = getScenarioSortLabel(sortMode);

  return (
    <div className="flex h-full flex-col bg-[#f5f5f7] dark:bg-[#1d1d1f]">
      <div className="border-b border-border bg-card/92 p-2.5 backdrop-blur-sm dark:bg-[#242426]/92">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleNewScenario}
            className={cnScenarioHeaderActionButton(false)}
            title="New Scenario"
            aria-label="New Scenario"
          >
            <SquarePen size={15} aria-hidden="true" />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={cnScenarioHeaderActionButton(sortMode !== DEFAULT_SCENARIO_SORT_MODE)}
                title={`Sort scenarios (${activeSortLabel})`}
                aria-label="Sort scenarios"
              >
                <ArrowUpDown size={15} aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44 rounded-lg border-border p-1.5 shadow-[rgba(0,0,0,0.22)_3px_5px_30px_0px]">
              <DropdownMenuRadioGroup
                value={sortMode}
                onValueChange={(value) => {
                  setSortMode(value as ScenarioSortMode);
                }}
              >
                {SCENARIO_SORT_OPTIONS.map((option) => (
                  <DropdownMenuRadioItem key={option.value} value={option.value}>
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-1.5 py-2">
        {loading ? (
          <div className="rounded-lg border border-dashed border-border bg-card p-3 text-xs text-muted-foreground">Loading...</div>
        ) : scenarios.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-card p-3 text-xs text-muted-foreground">No scenarios yet</div>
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
                          className="flex h-3 w-3 flex-shrink-0 items-center justify-center text-[var(--accent-text)]"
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
                        className={isActive ? 'truncate text-[13px] font-semibold' : 'truncate text-[13px]'}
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
                      className="rounded-lg p-1 transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
                      title={isRunningThisScenario ? 'Stop scenario' : 'Run scenario'}
                      disabled={isAnotherScenarioRunning}
                    >
                      {isRunningThisScenario ? (
                        <Square size={12} className="text-destructive" />
                      ) : executionStatus === 'running' ? (
                        <Loader2 size={12} className="animate-spin text-muted-foreground" />
                      ) : (
                        <Play size={12} className="text-[var(--accent-text)]" />
                      )}
                    </button>
                    <button
                      onClick={(e) => {
                        void handleRename(scenario, e);
                      }}
                      className="rounded-lg p-1 transition-colors hover:bg-secondary"
                      title="Rename"
                    >
                      <Pencil size={12} className="text-muted-foreground" />
                    </button>
                    <button
                      onClick={(e) => {
                        void handleDelete(scenario, e);
                      }}
                      className="rounded-lg p-1 transition-colors hover:bg-secondary"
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
    'group mb-1 flex cursor-pointer items-center justify-between rounded-lg border px-2.5 py-2 transition-colors',
    isActive
      ? 'border-primary/20 bg-primary/[0.08] shadow-[0_8px_20px_rgba(0,113,227,0.10)]'
      : 'border-transparent hover:border-border hover:bg-card',
  ].join(' ');
}

function cnScenarioHeaderActionButton(isActive: boolean) {
  return [
    'flex h-8 w-8 items-center justify-center rounded-lg border transition-colors',
    isActive
      ? 'border-primary/20 bg-primary/[0.08] text-[var(--accent-text)]'
      : 'border-transparent text-muted-foreground hover:border-border hover:bg-card hover:text-foreground',
  ].join(' ');
}

function cnScenarioSaveStatusDot(saveStatus: ScenarioSaveStatus) {
  if (saveStatus === 'modified') {
    return 'h-1.5 w-1.5 flex-shrink-0 rounded-full bg-destructive';
  }

  if (saveStatus === 'saving') {
    return 'h-1.5 w-1.5 flex-shrink-0 rounded-full bg-[#6e6e73] animate-pulse';
  }

  return 'h-1.5 w-1.5 flex-shrink-0 rounded-full bg-primary';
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

function getScenarioSortLabel(sortMode: ScenarioSortMode) {
  return SCENARIO_SORT_OPTIONS.find((option) => option.value === sortMode)?.label ?? 'Updated (Newest)';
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
