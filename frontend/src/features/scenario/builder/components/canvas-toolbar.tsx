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
  const isConnectMode = mode === 'connect';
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
