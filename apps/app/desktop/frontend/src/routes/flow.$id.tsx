import { createFileRoute } from '@tanstack/react-router';
import { RoutePending } from '@/components/route-pending';
import { ScenarioBuilder } from '@/features/scenario/builder/components/scenario-builder';
import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout';

export function FlowScenarioPage() {
  return <ScenarioBuilder />;
}

function FlowScenarioSidebarPending() {
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border p-2">
        <div className="h-8 animate-pulse rounded-md bg-muted" />
      </div>
      <div className="space-y-2 p-2">
        <div className="h-8 animate-pulse rounded-md bg-muted" />
        <div className="h-8 animate-pulse rounded-md bg-muted/80" />
        <div className="h-8 animate-pulse rounded-md bg-muted/60" />
      </div>
    </div>
  );
}

export function FlowScenarioPendingShell() {
  return (
    <div className="flex h-full min-h-0 bg-background">
      <aside
        data-testid="flow-sidebar-pending-shell"
        className="flex shrink-0 flex-col border-r border-border bg-card"
        style={{ width: FLOW_WORKSPACE_SIDEBAR_WIDTH }}
      >
        <FlowScenarioSidebarPending />
      </aside>

      <section className="min-h-0 min-w-0 flex-1">
        <RoutePending
          className="h-full"
          title="Loading scenario workspace..."
          description="시나리오 편집 화면을 준비하고 있습니다."
        />
      </section>
    </div>
  );
}

export const Route = createFileRoute('/flow/$id')({
  validateSearch: (search: Record<string, unknown>): { name?: string; testRun?: number; testWorkspace?: boolean | number } => ({
    ...(search.testWorkspace === true || typeof search.testWorkspace === 'number' && Number.isSafeInteger(search.testWorkspace) && search.testWorkspace > 0
      ? { testWorkspace: search.testWorkspace } : {}),
    name: typeof search.name === 'string' ? search.name : undefined,
    ...(typeof search.testRun === 'number' && Number.isSafeInteger(search.testRun) && search.testRun > 0 && search.testRun < Number.MAX_SAFE_INTEGER
      ? { testRun: search.testRun } : {}),
  }),
  component: FlowScenarioPage,
  pendingComponent: FlowScenarioPendingShell,
});
