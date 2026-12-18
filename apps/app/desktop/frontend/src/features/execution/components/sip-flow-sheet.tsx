import { Maximize2, Minimize2, X } from 'lucide-react';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogOverlay, DialogPortal, DialogSurface, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

const tool = 'text-muted-foreground hover:bg-accent hover:text-foreground';

export function SipFlowSheet({ onClose, children, status, returnFocus }: {
  onClose: () => void;
  children: ReactNode;
  status?: ReactNode;
  returnFocus?: RefObject<HTMLElement>;
}) {
  const { messages: { consoleInspector: copy, monitor } } = useI18n();
  const trigger = useRef<HTMLElement | null>(null);
  const [wide, setWide] = useState(false);
  const Resize = wide ? Minimize2 : Maximize2;
  const resizeLabel = wide ? copy.restore : copy.expand;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogPortal>
        <DialogOverlay className="bg-black/30" />
        <DialogSurface aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            if (event.target instanceof Element && event.target.closest('[data-reading-sip]')) event.preventDefault();
          }}
          onOpenAutoFocus={() => { if (document.activeElement instanceof HTMLElement) trigger.current = document.activeElement; }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (returnFocus?.current ?? trigger.current)?.focus({ preventScroll: true });
          }}
          className={cn('fixed inset-y-0 right-0 z-50 flex h-dvh w-full min-w-0 flex-col overflow-hidden border-l border-border bg-background text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring', !wide && 'max-w-[min(58rem,90vw)] has-[[data-sip-inspector]]:max-w-[min(92rem,96vw)] has-[[data-call-diagnostics]]:max-w-[min(82rem,96vw)] max-sm:max-w-full')}>
          <header className="flex min-h-12 shrink-0 items-center gap-2 border-b border-border bg-card px-4">
            <DialogTitle className="mr-auto truncate text-base font-semibold">{monitor.ladder}</DialogTitle>
            {status}
            <Button type="button" variant="ghost" size="icon-sm" aria-label={resizeLabel} title={resizeLabel} onClick={() => setWide(!wide)} className={cn(tool, 'max-sm:hidden')}>
              <Resize aria-hidden="true" className="size-4" />
            </Button>
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="icon-sm" title={copy.closeFlow} aria-label={copy.closeFlow} className={tool}><X aria-hidden="true" className="size-5" /></Button>
            </DialogClose>
          </header>
          {children}
        </DialogSurface>
      </DialogPortal>
    </Dialog>
  );
}
