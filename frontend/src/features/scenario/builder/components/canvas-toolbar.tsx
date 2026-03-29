import { Play, Save, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface CanvasToolbarProps {
  canSave: boolean;
  canRun: boolean;
  isRunning: boolean;
  onSave: () => void;
  onRunToggle: () => void;
}

export function CanvasToolbar({
  canSave,
  canRun,
  isRunning,
  onSave,
  onRunToggle,
}: CanvasToolbarProps) {
  return (
    <div className="flex items-center gap-1.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="rounded-lg bg-white/85 text-slate-700 shadow-xs hover:bg-white hover:text-slate-950 dark:bg-slate-950/85 dark:text-slate-200 dark:hover:bg-slate-900 dark:hover:text-white"
        onClick={onSave}
        disabled={!canSave}
        title="Save scenario (Ctrl+S)"
        aria-label="Save scenario"
      >
        <Save />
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
