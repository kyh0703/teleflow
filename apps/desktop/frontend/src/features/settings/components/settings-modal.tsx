import { Network, Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { SettingsGeneralPanel } from './settings-general-panel';
import { SettingsPanel } from './settings-panel';
import { useSettingsModal, type SettingsSection } from '../store/settings-modal-store';

const sections: Array<{ id: SettingsSection; icon: typeof Settings }> = [
  { id: 'general', icon: Settings },
  { id: 'pbx', icon: Network },
];

export function SettingsModal() {
  const { open, section, closeSettings, setSection } = useSettingsModal();
  const { messages } = useI18n();
  const copy = messages.settingsModal;

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) closeSettings(); }}>
      <DialogContent
        className="flex h-[min(720px,calc(100dvh-4rem))] w-[min(1080px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-xl border-border bg-card p-0 sm:rounded-xl"
      >
        <DialogTitle className="sr-only">{copy.title}</DialogTitle>
        <DialogDescription className="sr-only">{copy.description}</DialogDescription>
        <div className="flex min-h-0 flex-1">
          <nav aria-label={copy.title} className="flex w-48 shrink-0 flex-col gap-1 border-r border-border bg-muted/40 p-3 sm:w-56">
            <h2 className="px-2 pt-1 pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{copy.title}</h2>
            {sections.map(({ id, icon: Icon }) => (
              <Button
                key={id}
                type="button"
                variant="ghost"
                size="sm"
                aria-current={section === id ? 'page' : undefined}
                onClick={() => setSection(id)}
                className={cn(
                  'h-9 justify-start gap-2.5 px-2.5 text-[13px] font-medium',
                  section === id && 'bg-accent text-[var(--accent-text)] hover:bg-accent',
                )}
              >
                <Icon aria-hidden className="size-4 shrink-0" />
                {copy[id]}
              </Button>
            ))}
          </nav>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
            {section === 'general' ? <SettingsGeneralPanel /> : <SettingsPanel />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
