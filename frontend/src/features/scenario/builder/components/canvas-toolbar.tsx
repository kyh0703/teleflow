import { GitBranch, Hand, Play, Save, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { FlowInteractionMode } from '../hooks/use-flow-editor-controller';

interface CanvasToolbarProps {
  mode: FlowInteractionMode;
  canSave: boolean;
  canRun: boolean;
  isRunning: boolean;
  onModeChange: (mode: FlowInteractionMode) => void;
  onSave: () => void;
  onRunToggle: () => void;
}

export function CanvasToolbar({
  mode,
  canSave,
  canRun,
  isRunning,
  onModeChange,
  onSave,
  onRunToggle,
}: CanvasToolbarProps) {
  return (
    <div className="flex items-center gap-2 rounded-2xl border border-slate-300/80 bg-white/70 p-1.5 shadow-sm backdrop-blur-xl dark:border-slate-700/80 dark:bg-slate-950/55">
      <div
        className="flex items-center gap-1 rounded-xl border border-slate-200/80 bg-slate-100/80 p-1 dark:border-slate-800/80 dark:bg-slate-900/80"
        role="group"
        aria-label="Interaction mode"
      >
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={cn(
            'rounded-lg text-slate-600 hover:bg-white/80 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white',
            mode === 'drag' && 'bg-white text-slate-950 shadow-xs dark:bg-slate-800 dark:text-white'
          )}
          onClick={() => onModeChange('drag')}
          title="Drag mode (Space)"
          aria-label="Drag mode"
          aria-pressed={mode === 'drag'}
        >
          <Hand />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={cn(
            'rounded-lg text-slate-600 hover:bg-white/80 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white',
            mode === 'connect' && 'bg-white text-slate-950 shadow-xs dark:bg-slate-800 dark:text-white'
          )}
          onClick={() => onModeChange('connect')}
          title="Link mode (Space)"
          aria-label="Link mode"
          aria-pressed={mode === 'connect'}
        >
          <GitBranch />
        </Button>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="rounded-xl border-slate-300/80 bg-white/80 text-slate-800 shadow-none hover:bg-white dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-100 dark:hover:bg-slate-900"
        onClick={onSave}
        disabled={!canSave}
        title="Save scenario (Ctrl+S)"
        aria-label="Save scenario"
      >
        <Save />
        Save
      </Button>
      <Button
        type="button"
        variant={isRunning ? 'secondary' : 'default'}
        size="sm"
        className={cn(
          'rounded-xl',
          isRunning
            ? 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-slate-200'
            : ''
        )}
        onClick={onRunToggle}
        disabled={!canRun}
        title={isRunning ? 'Stop current scenario' : 'Run current scenario'}
        aria-label={isRunning ? 'Stop current scenario' : 'Run current scenario'}
      >
        {isRunning ? <Square /> : <Play />}
        {isRunning ? 'Stop' : 'Run'}
      </Button>
    </div>
  );
}
