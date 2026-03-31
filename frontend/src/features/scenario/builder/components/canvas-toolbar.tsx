import { Play, Save, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ScenarioSaveStatus } from '@/features/scenario/store/scenario-store';

interface CanvasToolbarProps {
  canSave: boolean;
  canRun: boolean;
  isRunning: boolean;
  onSave: () => void;
  onRunToggle: () => void;
  saveStatus: ScenarioSaveStatus;
}

const toolbarButtonChrome =
  'rounded-lg border border-slate-200/80 bg-white/75 shadow-xs transition-[transform,box-shadow,background-color,border-color,color] duration-200 ease-out motion-safe:transform-gpu enabled:motion-safe:hover:-translate-y-0.5 enabled:motion-safe:hover:scale-[1.02] enabled:hover:shadow-sm enabled:hover:bg-white/95 dark:border-slate-800/80 dark:bg-slate-950/75 dark:enabled:hover:bg-slate-900/90';
const toolbarIconMotion =
  'transition-transform duration-200 ease-out motion-safe:transform-gpu group-enabled:motion-safe:group-hover:scale-110';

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

function getRunButtonTone(canRun: boolean, isRunning: boolean) {
  if (!canRun) {
    return 'text-slate-400 dark:text-slate-500';
  }

  if (isRunning) {
    return 'border-slate-300/90 bg-slate-100/90 text-slate-950 hover:bg-slate-100 dark:border-slate-700/90 dark:bg-slate-900 dark:text-slate-50 dark:hover:bg-slate-900';
  }

  return 'text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-slate-50';
}

export function CanvasToolbar({
  canSave,
  canRun,
  isRunning,
  onSave,
  onRunToggle,
  saveStatus,
}: CanvasToolbarProps) {
  const saveStatusLabel = getSaveStatusLabel(saveStatus);

  return (
    <div className="flex items-center gap-1.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn('group', toolbarButtonChrome, getSaveButtonTone(canSave, saveStatus))}
        onClick={onSave}
        disabled={!canSave}
        title={`Save scenario (Ctrl+S) • ${saveStatusLabel}`}
        aria-label="Save scenario"
        data-save-status={saveStatus}
      >
        <Save className={cn(toolbarIconMotion, saveStatus === 'saving' ? 'animate-pulse' : '')} />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn('group', toolbarButtonChrome, getRunButtonTone(canRun, isRunning))}
        onClick={onRunToggle}
        disabled={!canRun}
        title={isRunning ? 'Stop current scenario' : 'Run current scenario'}
        aria-label={isRunning ? 'Stop current scenario' : 'Run current scenario'}
      >
        {isRunning ? <Square className={toolbarIconMotion} /> : <Play className={toolbarIconMotion} />}
      </Button>
    </div>
  );
}
