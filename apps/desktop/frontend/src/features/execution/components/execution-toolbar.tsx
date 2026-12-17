import { Play, Square, ToggleLeft } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  useExecutionActiveScenarioId,
  useExecutionActions,
  useExecutionLastRunResult,
  useExecutionStatus,
} from '../store/execution-store';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import { usePersistFlowSession } from '@/features/scenario/hooks/use-persist-flow-session';
import { useWorkspacePanelActions } from '@/layouts/store/workspace-panel-store';
import { useEngineApi } from '../hooks/use-engine-api';
import { useEngineRunningSync } from '../hooks/use-engine-running-sync';

const statusStyles: Record<string, string> = {
  idle: 'bg-muted text-muted-foreground',
  running: 'bg-yellow-100 text-yellow-800 border border-yellow-300',
  completed: 'bg-green-100 text-green-800 border border-green-300',
  failed: 'bg-red-100 text-red-800 border border-red-300',
  stopped: 'bg-orange-100 text-orange-800 border border-orange-300',
};

export function ExecutionToolbar() {
  const status = useExecutionStatus();
  const activeScenarioId = useExecutionActiveScenarioId();
  const lastRunResult = useExecutionLastRunResult();
  const { reset, syncEngineRunningState } = useExecutionActions();
  const { scenarioId: currentScenarioId } = useCurrentFlowScenario();
  const persistFlowSession = usePersistFlowSession();
  const { showExecutionTimeline } = useWorkspacePanelActions();
  const { startScenario, stopScenario } = useEngineApi();
  useEngineRunningSync(currentScenarioId);

  const handleStart = async () => {
    if (!currentScenarioId) {
      toast.warning('No scenario selected', {
        description: 'Please select or create a scenario first.',
      });
      return;
    }

    try {
      const didPersist = await persistFlowSession({ force: true, validate: true });
      if (!didPersist) {
        return;
      }

      showExecutionTimeline();
      reset({ clearInspection: false });
      await startScenario(currentScenarioId);
    } catch (error) {
      toast.error('Failed to start scenario', {
        description: String(error),
      });
    }
  };

  const handleStop = async () => {
    try {
      await stopScenario();
      syncEngineRunningState(false, null, undefined, {
        recordLastResult: false,
        clearInspection: true,
      });
    } catch (error) {
      toast.error('Failed to stop scenario', {
        description: String(error),
      });
    }
  };

  const isCurrentScenarioRunning =
    status === 'running' && activeScenarioId === currentScenarioId;
  const lastRunSummary =
    status !== 'running' && lastRunResult
      ? lastRunResult.outcome === 'failed'
        ? `Last failed${lastRunResult.failedNodeId ? ` at ${lastRunResult.failedNodeId}` : ''}${
            lastRunResult.failureReason ? `: ${lastRunResult.failureReason}` : ''
          }`
        : 'Last completed'
      : null;

  const handleToggle = async () => {
    if (isCurrentScenarioRunning) {
      await handleStop();
      return;
    }

    await handleStart();
  };

  return (
    <div className="flex items-center gap-2">
      {/* Mode indicator (Local only in Phase 03) */}
      <div className="flex items-center gap-1 px-2 py-1 rounded bg-muted text-xs text-muted-foreground">
        <ToggleLeft size={12} />
        <span>Local</span>
      </div>

      {/* Run / Stop toggle */}
      <Button
        type="button"
        size="custom"
        onClick={handleToggle}
        disabled={(!currentScenarioId && status !== 'running') || (status === 'running' && !isCurrentScenarioRunning)}
        className={`gap-1 rounded px-3 py-1 text-white disabled:cursor-not-allowed ${
          isCurrentScenarioRunning
            ? 'bg-red-600 hover:bg-red-700'
            : 'bg-green-600 hover:bg-green-700'
        }`}
        title={isCurrentScenarioRunning ? 'Stop current scenario' : 'Run current scenario'}
      >
        {isCurrentScenarioRunning ? <Square className="size-3.5" /> : <Play className="size-3.5" />}
        {isCurrentScenarioRunning ? 'Stop' : 'Run'}
      </Button>

      {/* Status badge */}
      <span className={`text-xs px-2 py-0.5 rounded-full ${statusStyles[status]}`}>
        {status}
      </span>
      {lastRunSummary ? (
        <span
          className={`max-w-[260px] truncate rounded-full border px-2 py-0.5 text-xs ${
            lastRunResult?.outcome === 'failed'
              ? 'border-red-300 bg-red-50 text-red-800'
              : 'border-green-300 bg-green-50 text-green-800'
          }`}
          title={lastRunSummary}
        >
          {lastRunSummary}
        </span>
      ) : null}
    </div>
  );
}
