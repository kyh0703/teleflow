import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ExecutionMonitor } from '@/features/monitor/execution-monitor';
import { useEffect, useState } from 'react';
import { ListScenarios } from '../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding';
import type { ScenarioListItemDTO } from '../../bindings/teleflow/internal/adapters/wails/binding/models';

function MonitorPage() {
  const navigate = useNavigate();
  const [scenarios, setScenarios] = useState<ScenarioListItemDTO[]>([]);
  useEffect(() => {
    let active = true;
    void ListScenarios().then((items) => { if (active) setScenarios(items); }, () => { if (active) setScenarios([]); });
    return () => { active = false; };
  }, []);
  return <ExecutionMonitor onOpenScenarios={() => void navigate({ to: '/flow' })} scenarios={scenarios} />;
}

export const Route = createFileRoute('/flow/monitor')({ component: MonitorPage });
