import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ExecutionMonitor } from '@/features/monitor/execution-monitor';
import { useQuery } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { ListScenarios } from '../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding';

function MonitorPage() {
  const navigate = useNavigate();
  const scenarios = useQuery({ queryKey: ['scenarios'], queryFn: () => ListScenarios() }, queryClient);
  return <ExecutionMonitor onOpenScenarios={() => void navigate({ to: '/flow' })} scenarios={scenarios.isError ? [] : scenarios.data} />;
}

export const Route = createFileRoute('/flow/monitor')({ component: MonitorPage });
