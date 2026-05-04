import { Link, createFileRoute } from '@tanstack/react-router';
import { Bell, ChevronLeft } from 'lucide-react';
import { useEffect } from 'react';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ScenarioTree } from '@/features/scenario/components/scenario-tree';
import { useI18n } from '@/lib/i18n/provider';
import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout';
import { useWorkspacePanelActions } from '@/layouts/store/workspace-panel-store';
import { HOME_NOTICE_ACCENT_CLASSES } from './flow.index';

export function FlowNoticesPage() {
  const { resetForFlowRoot } = useWorkspacePanelActions();
  const { messages } = useI18n();
  const copy = messages.flowHome;

  useEffect(() => {
    resetForFlowRoot();
  }, [resetForFlowRoot]);

  return (
    <div className="flex h-full min-h-0 bg-background">
      <aside
        data-testid="flow-sidebar-shell"
        className="flex shrink-0 flex-col border-r border-border bg-[#f5f5f7] dark:bg-[#1d1d1f]"
        style={{ width: FLOW_WORKSPACE_SIDEBAR_WIDTH }}
      >
        <ScenarioTree />
      </aside>

      <section className="min-h-0 flex-1 overflow-auto bg-[#f5f5f7] px-6 py-8 dark:bg-black sm:px-10 lg:px-14">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
          <Link
            to="/flow"
            className="inline-flex h-9 w-fit items-center gap-2 rounded-md px-2 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-secondary"
          >
            <ChevronLeft className="size-4" />
            {copy.backToFlow}
          </Link>

          <header className="rounded-lg border border-border bg-card px-5 py-5 shadow-[rgba(0,0,0,0.08)_0px_8px_24px_0px] dark:bg-[#242426]">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-[#fafafc] dark:bg-[#2a2a2d]">
                <Bell className="size-4 text-[var(--accent-text)]" />
              </div>
              <div>
                <h1 className="text-xl font-semibold text-foreground">{copy.noticesFullTitle}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{copy.noticesSubtitle}</p>
              </div>
            </div>
          </header>

          <div className="rounded-lg border border-border bg-card px-5 shadow-[rgba(0,0,0,0.08)_0px_8px_24px_0px] dark:bg-[#242426]">
            <ScrollArea
              data-testid="flow-notices-scroll"
              className="h-[calc(100vh-18rem)] min-h-64 max-h-[34rem] pr-2"
            >
              <div className="divide-y divide-border">
                {copy.noticeItems.map((item, index) => (
                  <article key={item.title} className="flex gap-4 py-5">
                    <div className={`mt-1 h-12 w-1 rounded-full ${index === 0 ? HOME_NOTICE_ACCENT_CLASSES[index] : 'bg-border'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary" className="h-6 rounded-md px-2 text-[11px]">
                          {item.category}
                        </Badge>
                        <span className="text-xs text-muted-foreground">{item.date}</span>
                      </div>
                      <h2 className="mt-2 text-base font-semibold text-foreground">{item.title}</h2>
                      <p className="mt-1 text-sm leading-6 text-muted-foreground">{item.summary}</p>
                    </div>
                  </article>
                ))}
              </div>
            </ScrollArea>
          </div>
        </div>
      </section>
    </div>
  );
}

export const Route = createFileRoute('/flow/notices')({
  component: FlowNoticesPage,
});
