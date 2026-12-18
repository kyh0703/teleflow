import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from '@tanstack/react-router';
import { History, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerClose, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import { useI18n } from '@/lib/i18n/provider';
import { AppSidebar } from '@/layouts/app-sidebar';
import { BackgroundCalls } from '@/features/phone/background-calls';
import { GlobalScheduleBar } from '@/features/execution/components/scenario-test-schedule';
import { RunLogSidebar } from './run-log-sidebar';
import { useRunLogStore } from '../store/run-log-store';

import { workspaceStorageKey } from '@/features/workspaces/storage';

const storageKey = workspaceStorageKey('teleflow-run-log-sidebar');
function readWidth() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    return typeof saved?.width === 'number' && saved.width >= 320 ? saved.width : 440;
  } catch { return 440; }
}

function LogDock({ children }: { children: ReactNode }) {
  const { messages: { runLogs: copy } } = useI18n();
  const [initialWidth] = useState(readWidth);
  const lastWidth = useRef(initialWidth);
  useEffect(() => () => {
    if (lastWidth.current !== initialWidth && typeof localStorage.setItem === 'function') {
      localStorage.setItem(storageKey, JSON.stringify({ width: lastWidth.current }));
    }
  }, [initialWidth]);
  return <>
    <ResizableHandle withHandle aria-label={copy.title} />
    <ResizablePanel id="run-log-sidebar-panel" defaultSize={`${initialWidth}px`} minSize="340px" maxSize="46%"
      onResize={({ inPixels }) => {
        if (inPixels >= 340) lastWidth.current = Math.round(inPixels);
      }}>
      {children}
    </ResizablePanel>
  </>;
}

function LogInspector({ compact, close }: { compact: boolean; close: () => void }) {
  const { messages: { runLogs: copy } } = useI18n();
  const { scenarioId } = useCurrentFlowScenario();
  const [host] = useState(() => {
    const node = document.createElement('div');
    node.className = 'h-full min-h-0 min-w-0';
    return node;
  });
  const mount = useCallback((element: HTMLDivElement | null) => {
    if (element) element.appendChild(host);
  }, [host]);
  const content = <div ref={mount} className="min-h-0 min-w-0 flex-1 overflow-hidden" />;
  const icon = <History aria-hidden className="size-4 shrink-0 text-[var(--accent-text)]" />;
  const dismiss = <Button type="button" size="icon-sm" variant="ghost" aria-label={copy.close} title={copy.close} onClick={close}><X /></Button>;
  return <>
    {compact ? (
      <Drawer open onOpenChange={(next, details) => {
        if (next) return;
        const target = details.event.target;
        if (target instanceof Element && target.closest('[role="listbox"],[role="menu"],[data-slot="dialog-content"],[data-reading-sip]')) {
          details.cancel();
          details.allowPropagation();
          return;
        }
        close();
      }}>
        <DrawerContent className="operator-surface h-[88dvh]">
          <DrawerHeader>
            {icon}
            <DrawerTitle className="operator-section-title mr-auto">{copy.title}</DrawerTitle>
            <DrawerClose render={<Button variant="ghost" size="icon-sm" aria-label={copy.close} title={copy.close} />}><X /></DrawerClose>
          </DrawerHeader>
          {content}
        </DrawerContent>
      </Drawer>
    ) : (
      <LogDock>
        <aside id="run-log-sidebar" aria-label={copy.title} className="operator-surface flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-l border-border">
          <div className="operator-bar flex h-10 shrink-0 items-center gap-2 pr-1.5 pl-3">
            {icon}
            <h2 className="operator-section-title mr-auto">{copy.title}</h2>
            {dismiss}
          </div>
          {content}
        </aside>
      </LogDock>
    )}
    {createPortal(<RunLogSidebar scenarioId={scenarioId} />, host)}
  </>;
}

export function RunLogWorkspace({ children }: { children: ReactNode }) {
  const location = useLocation();
  const fullPage = /^\/flow\/?$/.test(location.pathname) && location.search?.view === 'logs';
  const [inspecting, setInspecting] = useState(false);
  const open = inspecting && !fullPage;
  const workspace = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(false);

  useLayoutEffect(() => {
    const element = workspace.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setCompact(entry.contentRect.width < 960);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const request = useRunLogStore((state) => state.request);
  const comparison = useRunLogStore((state) => state.comparison);

  useEffect(() => {
    if (fullPage) setInspecting(false);
    else if (request || comparison) setInspecting(true);
  }, [request, comparison, fullPage]);


  return <div className="operator-shell flex h-full w-full text-foreground">
    <AppSidebar />
    <main ref={workspace} className="@container/workspace flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <BackgroundCalls />
      <GlobalScheduleBar />
      <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
        <ResizablePanel id="run-log-canvas" minSize="54%">
          <div className="h-full min-h-0 min-w-0 overflow-hidden">{children}</div>
        </ResizablePanel>
        {open && <LogInspector compact={compact} close={() => setInspecting(false)} />}
      </ResizablePanelGroup>
    </main>
  </div>;
}
