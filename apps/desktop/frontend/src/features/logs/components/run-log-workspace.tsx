import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { PanelRight, X } from 'lucide-react';
import { usePanelRef } from 'react-resizable-panels';
import { Button } from '@/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import { useI18n } from '@/lib/i18n/provider';
import { RunLogSidebar } from './run-log-sidebar';
import { useRunLogStore } from '../store/run-log-store';

const storageKey = 'teleflow-run-log-sidebar';
function readPreferences(): { open: boolean; width: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    return { open: saved?.open === true, width: typeof saved?.width === 'number' && saved.width >= 320 ? saved.width : 440 };
  } catch { return { open: false, width: 440 }; }
}

function ConnectedSidebar() {
  const { scenarioId } = useCurrentFlowScenario();
  return <RunLogSidebar scenarioId={scenarioId} />;
}

export function RunLogWorkspace({ children }: { children: ReactNode }) {
  const { messages } = useI18n();
  const copy = messages.runLogs;
  const [preferences, setPreferences] = useState(readPreferences);
  const panelRef = usePanelRef();
  const { open, width } = preferences;
  const request = useRunLogStore((state) => state.request);
  const comparison = useRunLogStore((state) => state.comparison);

  useEffect(() => {
    if (request || comparison) setPreferences((current) => ({ ...current, open: true }));
  }, [request, comparison]);

  useEffect(() => {
    if (typeof localStorage.setItem === 'function') localStorage.setItem(storageKey, JSON.stringify(preferences));
  }, [preferences]);

  useLayoutEffect(() => {
    panelRef.current?.resize(open ? `${width}px` : '0%');
  }, [open, panelRef]);

  return <div className="flex h-full min-h-0 min-w-0 flex-col">
    <div className="flex h-9 shrink-0 items-center justify-end border-b border-border bg-card px-2">
      <Button size="sm" variant={open ? 'secondary' : 'ghost'} aria-expanded={open} aria-controls="run-log-sidebar" onClick={() => setPreferences((current) => ({ ...current, open: !current.open }))}>
        <PanelRight className="size-3.5" />{copy.title}
      </Button>
    </div>
    <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
      <ResizablePanel id="run-log-canvas" minSize="20%"><div className="h-full min-h-0">{children}</div></ResizablePanel>
      <ResizableHandle withHandle disabled={!open} className={open ? undefined : 'hidden'} aria-label={copy.title} />
      <ResizablePanel id="run-log-sidebar-panel" panelRef={panelRef} defaultSize={open ? `${width}px` : '0%'} minSize={open ? '320px' : '0%'} maxSize="75%" onResize={(size) => {
        if (open && size.inPixels >= 320) setPreferences((current) => Math.abs(current.width - size.inPixels) < 1 ? current : { ...current, width: size.inPixels });
      }}>
        {open && <aside id="run-log-sidebar" aria-label={copy.title} className="flex h-full min-h-0 flex-col border-l border-border">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-muted/40 px-3"><h1 className="text-xs font-semibold">{copy.title}</h1><Button size="icon-sm" variant="ghost" aria-label={copy.close} onClick={() => setPreferences((current) => ({ ...current, open: false }))}><X className="size-3.5" /></Button></div>
          <div className="min-h-0 flex-1"><ConnectedSidebar /></div>
        </aside>}
      </ResizablePanel>
    </ResizablePanelGroup>
  </div>;
}
