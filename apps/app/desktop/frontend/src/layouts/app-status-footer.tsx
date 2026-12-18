import { Check, Loader2 } from 'lucide-react';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import { useScenarioSaveStatus } from '@/features/scenario/store/scenario-store';
import { WorkspaceBar } from '@/features/workspaces/workspace-bar';
import { useI18n } from '@/lib/i18n/provider';

export function AppStatusFooter() {
  const { scenarioId, scenarioName } = useCurrentFlowScenario();
  const { messages } = useI18n();
  const status = useScenarioSaveStatus();

  return (
    <footer
      aria-label="Application status"
      className="flex min-h-6 shrink-0 items-center gap-3 bg-sidebar px-4 pb-1 text-[11px] text-sidebar-foreground empty:hidden [&_button_svg]:text-current [&_button:hover]:text-foreground"
    >
      <WorkspaceBar />
      {scenarioId && (
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium" title={scenarioName ?? undefined}>
            {scenarioName || messages.flowHome.scenario}
          </span>
          <span role="status" className="inline-flex shrink-0 items-center gap-1">
            {status === 'saving' ? <Loader2 aria-hidden className="size-3 motion-safe:animate-spin" />
              : status === 'modified' ? <span className="size-1.5 rounded-full bg-primary" />
              : <Check aria-hidden className="size-3" />}
            {messages.scenarioTree.saveStatuses[status]}
          </span>
        </div>
      )}
    </footer>
  );
}
