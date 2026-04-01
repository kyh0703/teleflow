import { createFileRoute } from '@tanstack/react-router';
import { Sparkles, WandSparkles } from 'lucide-react';
import { useEffect } from 'react';
import { ScenarioTree } from '@/features/scenario/components/scenario-tree';
import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout';
import { useWorkspacePanelActions } from '@/layouts/store/workspace-panel-store';

export function FlowEmptyShell() {
  const { resetForFlowRoot } = useWorkspacePanelActions();

  useEffect(() => {
    resetForFlowRoot();
  }, [resetForFlowRoot]);

  return (
    <div className="flex h-full min-h-0 bg-background">
      <aside
        data-testid="flow-sidebar-shell"
        className="flex shrink-0 flex-col border-r border-border bg-muted/20"
        style={{ width: FLOW_WORKSPACE_SIDEBAR_WIDTH }}
      >
        <ScenarioTree />
      </aside>

      <section className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(15,23,42,0.08) 1px, transparent 1px)',
            backgroundSize: '100% 100%, 24px 24px',
          }}
        />
        <div className="pointer-events-none absolute left-[-8%] top-[8%] h-72 w-72 rounded-full bg-rose-200/20 blur-[120px] dark:bg-rose-500/10" />
        <div className="pointer-events-none absolute bottom-[4%] right-[-6%] h-80 w-80 rounded-full bg-indigo-200/20 blur-[140px] dark:bg-indigo-500/10" />

        <div className="relative flex h-full w-full items-center justify-center px-6 py-8 sm:px-10 lg:px-14">
          <div className="grid w-full max-w-6xl items-center gap-10 rounded-[34px] border border-black/6 bg-white/72 p-6 shadow-[0_36px_120px_-56px_rgba(15,23,42,0.38)] backdrop-blur-xl dark:border-white/10 dark:bg-slate-950/52 lg:grid-cols-[1.05fr_0.95fr] lg:p-8">
            <div className="relative overflow-hidden rounded-[28px] border border-slate-200/80 bg-[#111215] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] dark:border-white/10">
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(244,114,182,0.18),transparent_34%),linear-gradient(135deg,rgba(99,102,241,0.14),rgba(255,255,255,0))]" />
              <div className="relative h-[260px] overflow-hidden rounded-[22px] border border-white/10 bg-[#15171b] sm:h-[320px]">
                <div className="absolute inset-0 bg-[radial-gradient(circle,rgba(255,255,255,0.08)_1px,transparent_1px)] bg-[size:22px_22px] opacity-40" />
                <div className="absolute left-8 top-8 flex items-center gap-2 rounded-full bg-white/8 px-3 py-1 text-[11px] font-medium uppercase tracking-[0.2em] text-white/70">
                  <Sparkles className="size-3" />
                  Flow workspace
                </div>
                <div className="absolute left-10 top-24 h-14 w-28 rounded-2xl bg-white/96 shadow-[0_18px_40px_-24px_rgba(15,23,42,0.65)]" />
                <div className="absolute left-[9.5rem] top-[7.35rem] h-px w-28 bg-white/28" />
                <div className="absolute right-12 top-16 h-16 w-32 rounded-2xl bg-violet-500/92 shadow-[0_18px_40px_-24px_rgba(139,92,246,0.65)]" />
                <div className="absolute right-24 bottom-16 h-14 w-28 rounded-2xl bg-fuchsia-500/88 shadow-[0_18px_40px_-24px_rgba(217,70,239,0.7)]" />
                <div className="absolute left-1/2 top-[9.5rem] h-20 w-px -translate-x-1/2 bg-white/18" />
                <div className="absolute left-[calc(50%-2px)] top-[13.75rem] h-px w-28 bg-white/18" />
                <div className="absolute left-[calc(50%-2px)] top-[13.75rem] h-px w-28 -translate-x-full bg-white/18" />
                <div className="absolute left-1/2 top-[12.9rem] h-3 w-3 -translate-x-1/2 rounded-full border-2 border-white/70 bg-[#15171b]" />
                <div className="absolute bottom-5 right-5 rounded-2xl border border-white/10 bg-white/6 px-4 py-3 text-left text-[11px] uppercase tracking-[0.18em] text-white/58">
                  drag, link, run
                </div>
              </div>
            </div>

            <div className="flex min-h-[260px] flex-col justify-center text-left sm:min-h-[320px]">
              <div className="inline-flex w-fit items-center gap-2 rounded-full border border-black/8 bg-white/82 px-4 py-2 text-[11px] font-medium uppercase tracking-[0.22em] text-muted-foreground shadow-[0_12px_30px_-22px_rgba(15,23,42,0.35)] dark:border-white/12 dark:bg-white/6">
                <WandSparkles className="size-3.5 text-primary" />
                SIP scenario builder
              </div>

              <div className="mt-6 max-w-xl">
                <h1 className="text-balance text-[clamp(2.5rem,5vw,4.5rem)] font-black leading-[0.92] tracking-[-0.06em] text-foreground">
                  Design the next SIP dialog without the noise.
                </h1>
                <p className="mt-5 max-w-lg text-[15px] leading-7 text-muted-foreground sm:text-base">
                  Keep the canvas empty until you choose a scenario, then move straight into the editor.
                  Build call flows visually, not by chasing scattered controls.
                </p>
              </div>

              <div className="mt-8 flex flex-wrap gap-3 text-sm">
                <div className="rounded-full border border-black/8 bg-white/78 px-4 py-2 text-foreground shadow-[0_10px_30px_-24px_rgba(15,23,42,0.32)] dark:border-white/10 dark:bg-white/6 dark:text-white/86">
                  1. Create or pick a scenario
                </div>
                <div className="rounded-full border border-black/8 bg-white/78 px-4 py-2 text-foreground shadow-[0_10px_30px_-24px_rgba(15,23,42,0.32)] dark:border-white/10 dark:bg-white/6 dark:text-white/86">
                  2. Open the flow editor
                </div>
                <div className="rounded-full border border-black/8 bg-white/78 px-4 py-2 text-foreground shadow-[0_10px_30px_-24px_rgba(15,23,42,0.32)] dark:border-white/10 dark:bg-white/6 dark:text-white/86">
                  3. Run and inspect
                </div>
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
