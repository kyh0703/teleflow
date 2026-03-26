import { createFileRoute } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import { NodePalette } from '@/features/scenario/builder/components/node-palette';
import { ScenarioTree } from '@/features/scenario/components/scenario-tree';
import {
  useWorkspaceLeftPanel,
} from '@/layouts/store/workspace-panel-store';

function KeywordCard({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-[0.26em] border border-black/6 bg-white px-[0.24em] pb-[0.09em] pt-[0.03em] shadow-[0_20px_60px_-34px_rgba(15,23,42,0.28)] dark:border-white/10 dark:bg-zinc-950 ${className}`}
    >
      <span className="bg-[linear-gradient(135deg,#4f46e5_0%,#8b5cf6_45%,#ec4899_100%)] bg-clip-text text-transparent">
        {children}
      </span>
    </span>
  );
}

function FlowEmptyShell() {
  const leftPanel = useWorkspaceLeftPanel();
  const hasLeftSidebar = leftPanel !== 'closed';

  return (
    <div className="flex h-full min-h-0 bg-background">
      {hasLeftSidebar ? (
        <aside className="flex w-80 shrink-0 flex-col border-r border-border bg-muted/20">
          {leftPanel === 'scenario' ? <ScenarioTree /> : null}
          {leftPanel === 'palette' ? (
            <div className="overflow-y-auto p-2">
              <NodePalette />
            </div>
          ) : null}
        </aside>
      ) : null}

      <section className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(180deg, rgba(99,102,241,0.06) 0%, rgba(255,255,255,0) 28%), radial-gradient(circle, rgba(15,23,42,0.06) 1px, transparent 1px)',
            backgroundSize: '100% 100%, 24px 24px',
          }}
        />
        <div className="pointer-events-none absolute left-[-10%] top-[10%] h-72 w-72 rounded-full bg-fuchsia-300/18 blur-[120px] dark:bg-fuchsia-500/10" />
        <div className="pointer-events-none absolute bottom-[6%] right-[-6%] h-80 w-80 rounded-full bg-indigo-300/18 blur-[120px] dark:bg-indigo-500/10" />

        <div className="relative mx-auto flex w-full max-w-6xl flex-col items-center px-6 py-14 text-center sm:px-10 lg:px-14">
          <div className="mb-8 inline-flex w-fit items-center gap-2 rounded-full border border-black/8 bg-white/78 px-4 py-2 text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground shadow-[0_12px_32px_-24px_rgba(15,23,42,0.45)] backdrop-blur-md dark:border-white/12 dark:bg-white/8">
            <Sparkles className="size-3.5 text-primary" />
            SIP Scenario Builder
          </div>

          <div className="relative max-w-[min(100%,74rem)]">
            <div className="pointer-events-none absolute inset-0 hidden lg:block">
              <svg viewBox="0 0 1200 440" className="h-full w-full overflow-visible">
                <path
                  d="M 0 84 H 150"
                  fill="none"
                  stroke="url(#hero-connector)"
                  strokeDasharray="4 5"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <circle cx="150" cy="84" r="9" fill="white" stroke="#8b5cf6" strokeWidth="3" />
                <path
                  d="M 1040 144 L 1040 246 Q 1040 280 1002 280 H 920"
                  fill="none"
                  stroke="url(#hero-connector)"
                  strokeDasharray="4 5"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <circle cx="1040" cy="144" r="9" fill="white" stroke="#8b5cf6" strokeWidth="3" />
                <circle cx="920" cy="280" r="9" fill="white" stroke="#8b5cf6" strokeWidth="3" />
                <defs>
                  <linearGradient id="hero-connector" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#6366f1" />
                    <stop offset="100%" stopColor="#a855f7" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            <div className="relative z-10">
              <div className="flex flex-wrap items-end justify-center gap-x-4 gap-y-3 text-[clamp(2.8rem,7.2vw,6rem)] font-black leading-[0.9] tracking-[-0.065em] text-foreground">
                <KeywordCard>Model</KeywordCard>
                <span>SIP</span>
                <KeywordCard>dialogs</KeywordCard>
              </div>
              <div className="mt-2 flex flex-wrap items-end justify-center gap-x-4 gap-y-3 text-[clamp(2.8rem,7.2vw,6rem)] font-black leading-[0.9] tracking-[-0.065em] text-foreground">
                <span>inside</span>
                <KeywordCard>SipFlow</KeywordCard>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export const Route = createFileRoute('/flow/')({
  component: FlowEmptyShell,
});
