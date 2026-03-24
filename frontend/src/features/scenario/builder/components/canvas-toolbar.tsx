import { Play, Redo2, Save, Square, Trash2, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface CanvasToolbarProps {
  canSave: boolean;
  canRun: boolean;
  isRunning: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canDelete: boolean;
  onSave: () => void;
  onRunToggle: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDelete: () => void;
}

export function CanvasToolbar({
  canSave,
  canRun,
  isRunning,
  canUndo,
  canRedo,
  canDelete,
  onSave,
  onRunToggle,
  onUndo,
  onRedo,
  onDelete,
}: CanvasToolbarProps) {
  return (
    <div className="flex items-center gap-1 rounded-2xl border border-slate-300/80 bg-white/55 p-1 backdrop-blur-xl dark:border-slate-700/80 dark:bg-slate-950/40">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 rounded-xl text-slate-700 hover:bg-white/65 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-900/55 dark:hover:text-white"
        onClick={onRunToggle}
        disabled={!canRun}
        title={isRunning ? 'Stop current scenario' : 'Run current scenario'}
        aria-label={isRunning ? 'Stop current scenario' : 'Run current scenario'}
      >
        {isRunning ? <Square /> : <Play />}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 rounded-xl text-slate-700 hover:bg-white/65 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-900/55 dark:hover:text-white"
        onClick={onSave}
        disabled={!canSave}
        title="Save scenario (Ctrl+S)"
        aria-label="Save scenario"
      >
        <Save />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 rounded-xl text-slate-700 hover:bg-white/65 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-900/55 dark:hover:text-white"
        onClick={onUndo}
        disabled={!canUndo}
        title="Undo (Ctrl/Cmd+Z)"
        aria-label="Undo"
      >
        <Undo2 />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 rounded-xl text-slate-700 hover:bg-white/65 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-900/55 dark:hover:text-white"
        onClick={onRedo}
        disabled={!canRedo}
        title="Redo (Ctrl/Cmd+Shift+Z)"
        aria-label="Redo"
      >
        <Redo2 />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 rounded-xl text-destructive hover:bg-destructive/12 hover:text-destructive"
        onClick={onDelete}
        disabled={!canDelete}
        title="Delete selection (Delete/Backspace)"
        aria-label="Delete selection"
      >
        <Trash2 />
      </Button>
    </div>
  );
}
