import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n/provider';
import { SettingsGeneralPanel } from './settings-general-panel';
import { useSettingsModal } from '../store/settings-modal-store';

export function SettingsModal() {
  const open = useSettingsModal(state => state.open);
  const closeSettings = useSettingsModal(state => state.closeSettings);
  const { messages } = useI18n();
  const copy = messages.settingsModal;

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) closeSettings(); }}>
      <DialogContent
        className="flex max-h-[min(760px,calc(100dvh-4rem))] w-[min(920px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-xl border-border bg-card p-0 sm:rounded-xl"
      >
        <DialogTitle className="sr-only">{copy.title}</DialogTitle>
        <DialogDescription className="sr-only">{copy.description}</DialogDescription>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <SettingsGeneralPanel />
        </div>
      </DialogContent>
    </Dialog>
  );
}
