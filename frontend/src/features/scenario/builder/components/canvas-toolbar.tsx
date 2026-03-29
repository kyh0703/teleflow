import { GitBranch, Hand, Play, Save, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ScenarioSaveStatus } from '@/features/scenario/store/scenario-store';
import type { FlowInteractionMode } from '../hooks/use-flow-editor-controller';

interface CanvasToolbarProps {
  mode: FlowInteractionMode;
  canSave: boolean;
  canRun: boolean;
  isRunning: boolean;
  onModeChange: (mode: FlowInteractionMode) => void;
  onSave: () => void;
  onRunToggle: () => void;
  saveStatus: ScenarioSaveStatus;
}

function getSaveButtonTone(canSave: boolean, saveStatus: ScenarioSaveStatus) {
  if (!canSave) {
    return 'text-slate-400 dark:text-slate-500';
  }

  if (saveStatus === 'modified') {
    return 'text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300';
  }

  if (saveStatus === 'saving') {
    return 'text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300';
  }

  return 'text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-300';
}

function getSaveStatusLabel(saveStatus: ScenarioSaveStatus) {
  if (saveStatus === 'modified') {
    return 'unsaved changes';
  }

  if (saveStatus === 'saving') {
    return 'saving';
  }

  return 'saved';
}

export function CanvasToolbar({
  mode,
  canSave,
  canRun,
  isRunning,
  onModeChange,
  onSave,
  onRunToggle,
  saveStatus,
}: CanvasToolbarProps) {
  const isConnectMode = mode === 'connect';
  const saveStatusLabel = getSaveStatusLabel(saveStatus);
  const handleModeToggle = () => {
    onModeChange(isConnectMode ? 'drag' : 'connect');
  };

  return (
    <div className="flex items-center gap-1.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn(
          'rounded-xl bg-white/88 shadow-xs ring-1 ring-black/6 hover:bg-white dark:bg-slate-950/88 dark:ring-white/10 dark:hover:bg-slate-900',
          'text-slate-950 dark:text-white'
        )}
        onClick={handleModeToggle}
        title={isConnectMode ? 'Link mode active. Click to switch to Drag mode (Space)' : 'Drag mode active. Click to switch to Link mode (Space)'}
        aria-label="Toggle interaction mode"
        aria-pressed={isConnectMode}
      >
        {isConnectMode ? <GitBranch /> : <Hand />}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn(
          'rounded-lg bg-white/85 shadow-xs hover:bg-white dark:bg-slate-950/85 dark:hover:bg-slate-900',
          getSaveButtonTone(canSave, saveStatus)
        )}
        onClick={onSave}
        disabled={!canSave}
        title={`Save scenario (Ctrl+S) • ${saveStatusLabel}`}
        aria-label="Save scenario"
        data-save-status={saveStatus}
      >
        <Save className={cn(saveStatus === 'saving' ? 'animate-pulse' : '')} />
      </Button>
      <Button
        type="button"
        variant={isRunning ? 'secondary' : 'default'}
        size="icon-sm"
        className={cn(
          'rounded-lg shadow-xs',
          isRunning
            ? 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-slate-200'
            : 'bg-slate-950 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-slate-200'
        )}
        onClick={onRunToggle}
        disabled={!canRun}
        title={isRunning ? 'Stop current scenario' : 'Run current scenario'}
        aria-label={isRunning ? 'Stop current scenario' : 'Run current scenario'}
      >
        {isRunning ? <Square /> : <Play />}
      </Button>
    </div>
  );
}
