import { useLocation } from '@tanstack/react-router';

interface CurrentFlowScenario {
  scenarioId: string | null;
  scenarioName: string | null;
  isFlowRoot: boolean;
  isFlowScenarioRoute: boolean;
}

export function useCurrentFlowScenario(): CurrentFlowScenario {
  const location = useLocation();
  const pathname = location.pathname;
  const match = pathname.match(/^\/flow\/([^/]+)$/);
  const searchStr =
    typeof (location as { searchStr?: string }).searchStr === 'string'
      ? (location as { searchStr?: string }).searchStr!
      : typeof window !== 'undefined'
        ? window.location.search
        : '';

  const searchParams = new URLSearchParams(searchStr);

  return {
    scenarioId: match ? decodeURIComponent(match[1]) : null,
    scenarioName: searchParams.get('name'),
    isFlowRoot: pathname === '/flow' || pathname === '/flow/',
    isFlowScenarioRoute: Boolean(match),
  };
}
