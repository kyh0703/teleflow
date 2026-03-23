import { createFileRoute } from '@tanstack/react-router';
import { ScenarioBuilder } from '@/features/scenario/builder/components/scenario-builder';

export const Route = createFileRoute('/flow/')({
  component: () => <ScenarioBuilder activePanel={null} />,
});
