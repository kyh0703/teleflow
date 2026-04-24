import { Play, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface CanvasToolbarProps {
  canRun: boolean;
  isRunning: boolean;
  onRunToggle: () => void;
}

const toolbarButtonChrome =
  'rounded-lg border border-black/10 bg-white/92 shadow-[rgba(0,0,0,0.22)_3px_5px_30px_0px] backdrop-blur-sm transition-[transform,box-shadow,background-color,border-color,color] duration-200 ease-out motion-safe:transform-gpu enabled:motion-safe:hover:-translate-y-0.5 enabled:hover:shadow-[rgba(0,0,0,0.18)_3px_5px_24px_0px] dark:border-white/12 dark:bg-[#242426]/92';
const toolbarIconMotion =
  'transition-transform duration-200 ease-out motion-safe:transform-gpu group-enabled:motion-safe:group-hover:scale-110';

function getRunButtonTone(canRun: boolean, isRunning: boolean) {
  if (!canRun) {
    return 'text-[#6e6e73] dark:text-white/38';
  }

  if (isRunning) {
    return 'border-[#d2d2d7] bg-[#ededf2] text-[#1d1d1f] hover:bg-[#e1e1e6] dark:border-white/14 dark:bg-[#2a2a2d] dark:text-white dark:hover:bg-[#303033]';
  }

  return 'border-transparent bg-primary text-white hover:bg-[#0066cc] hover:text-white shadow-[0_12px_28px_rgba(0,113,227,0.24)] dark:bg-primary dark:hover:bg-[#0066cc]';
}

export function CanvasToolbar({
  canRun,
  isRunning,
  onRunToggle,
}: CanvasToolbarProps) {
  return (
    <div className="flex items-center gap-1.5">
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
