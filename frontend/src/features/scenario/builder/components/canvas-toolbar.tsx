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
  'rounded-xl border border-white/80 bg-white/88 shadow-[0_10px_24px_rgba(28,28,30,0.08)] backdrop-blur-sm transition-[transform,box-shadow,background-color,border-color,color] duration-200 ease-out motion-safe:transform-gpu enabled:motion-safe:hover:-translate-y-0.5 enabled:motion-safe:hover:scale-[1.02] enabled:hover:shadow-[0_14px_30px_rgba(28,28,30,0.11)] dark:border-white/10 dark:bg-slate-950/78 dark:shadow-[0_10px_24px_rgba(0,0,0,0.28)]';
const toolbarIconMotion =
  'transition-transform duration-200 ease-out motion-safe:transform-gpu group-enabled:motion-safe:group-hover:scale-110';

function getSaveButtonTone(canSave: boolean, saveStatus: ScenarioSaveStatus) {
  if (!canSave) {
    return 'text-slate-400 dark:text-slate-500';
  }

  if (saveStatus === 'modified') {
    return 'border-rose-200/80 bg-rose-50/90 text-rose-600 hover:bg-rose-100 dark:border-rose-500/25 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/15';
  }

  if (saveStatus === 'saving') {
    return 'border-amber-200/80 bg-amber-50/90 text-amber-700 hover:bg-amber-100 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200 dark:hover:bg-amber-400/15';
  }

  return 'border-emerald-200/80 bg-emerald-50/90 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-emerald-200 dark:hover:bg-emerald-400/15';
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

  return 'border-primary/15 bg-primary text-primary-foreground hover:bg-primary/92 hover:text-primary-foreground shadow-[0_12px_28px_rgba(91,118,254,0.20)] dark:border-primary/10 dark:bg-primary dark:text-primary-foreground';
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
