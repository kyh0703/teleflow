import { createFileRoute } from '@tanstack/react-router';
import { RoutePending } from '@/components/route-pending';
import { ScenarioBuilder } from '@/features/scenario/builder/components/scenario-builder';

export function FlowScenarioPage() {
  return <ScenarioBuilder />;
}

export const Route = createFileRoute('/flow/$id')({
  validateSearch: (search: Record<string, unknown>) => ({
    name: typeof search.name === 'string' ? search.name : undefined,
  }),
  component: FlowScenarioPage,
  pendingComponent: () => (
    <RoutePending
      title="Loading scenario workspace..."
      description="시나리오 편집 화면을 준비하고 있습니다."
    />
  ),
});
