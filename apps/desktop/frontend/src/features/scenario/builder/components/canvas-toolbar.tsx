import { Loader2, Play, Save, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import type { ScenarioSaveStatus } from '@/features/scenario/store/scenario-store';

interface CanvasToolbarProps {
  canSave: boolean;
  canRun: boolean;
  isRunning: boolean;
  onSave: () => void;
  onRunToggle: () => void;
  saveStatus: ScenarioSaveStatus;
}

const toolbarButton = 'gap-1.5 rounded-full text-[13px] @min-[26rem]:w-auto @min-[26rem]:px-3';

export function CanvasToolbar({
  canSave,
  canRun,
  isRunning,
  onSave,
  onRunToggle,
  saveStatus,
}: CanvasToolbarProps) {
  const { messages } = useI18n();
  const copy = messages.canvasToolbar;
  const saveStatusLabel = copy.saveStatuses[saveStatus];

  return (
    <>
      {!isRunning && <Button
        type="button"
        variant="ghost"
        size="icon"
        className={cn(toolbarButton, saveStatus === 'modified' && 'bg-accent text-[var(--accent-text)]')}
        aria-keyshortcuts="Control+s Meta+s"
        onClick={onSave}
        disabled={!canSave}
        title={copy.saveTitle.replace('{status}', saveStatusLabel)}
        aria-label={copy.saveLabel}
        data-save-status={saveStatus}
      >
        {saveStatus === 'saving' ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Save aria-hidden="true" />}
        <span className="hidden @min-[26rem]:inline">{copy.save}</span>
      </Button>}
      <Button
        type="button"
        variant={isRunning ? 'destructive' : 'default'}
        size="icon"
        className="gap-1.5 rounded-full text-[13px] font-semibold @min-[15rem]:w-auto @min-[15rem]:min-w-20 @min-[15rem]:px-4"
        onClick={onRunToggle}
        disabled={!canRun}
        title={isRunning ? copy.stopLabel : copy.runLabel}
        aria-label={isRunning ? copy.stopLabel : copy.runLabel}
      >
        {isRunning ? <Square aria-hidden="true" className="size-3 fill-current" /> : <Play aria-hidden="true" className="size-3.5 fill-current" />}
        <span className="hidden @min-[15rem]:inline">{isRunning ? copy.stop : copy.run}</span>
      </Button>
    </>
  );
}
