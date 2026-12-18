import { createFileRoute } from '@tanstack/react-router';
import { TestDesk } from '@/features/desk/test-desk';

export const Route = createFileRoute('/flow/soak')({
  validateSearch: (search): { scenarioId?: string } =>
    typeof search.scenarioId === 'string' ? { scenarioId: search.scenarioId } : {},
  component: PerformancePage,
});

function PerformancePage() {
  const { scenarioId } = Route.useSearch();
  return <TestDesk key={scenarioId} initialScenarioId={scenarioId} />;
}
