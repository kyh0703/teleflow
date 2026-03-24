import { cn } from '@/lib/utils';
import type { FlowInteractionMode } from '../hooks/use-flow-editor-controller';

interface ModeIndicatorProps {
  mode: FlowInteractionMode;
  onToggle: () => void;
}

export function ModeIndicator({ mode, onToggle }: ModeIndicatorProps) {
  const isDragMode = mode === 'drag';
  const label = isDragMode ? 'DRAG' : 'LINK';

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={`Toggle interaction mode. Current mode: ${label}`}
      title={`${label} mode (Space)`}
      className={cn(
        'flex h-9 items-center justify-center rounded-2xl border border-white/35 bg-white/45 px-4 text-[11px] font-semibold tracking-[0.24em] backdrop-blur-xl transition-colors dark:border-white/10 dark:bg-slate-950/35',
        isDragMode
          ? 'text-slate-700 hover:bg-white/55 dark:text-slate-200 dark:hover:bg-slate-950/45'
          : 'bg-sky-100/55 text-sky-700 hover:bg-sky-100/70 dark:bg-sky-400/10 dark:text-sky-200 dark:hover:bg-sky-400/14'
      )}
    >
      <span className="leading-none">{label}</span>
    </button>
  );
}
