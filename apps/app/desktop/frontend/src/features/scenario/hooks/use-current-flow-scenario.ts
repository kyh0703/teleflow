import { useLocation } from '@tanstack/react-router';

interface CurrentFlowScenario {
  scenarioId: string | null;
  scenarioName: string | null;
  testRunId?: number;
  testWorkspace?: string;
  isFlowRoot: boolean;
  isFlowScenarioRoute: boolean;
}

const STATIC_FLOW_ROUTES = new Set(['notices', 'dashboard', 'monitor', 'phone', 'sdp', 'pcap', 'soak']);

export function useCurrentFlowScenario(): CurrentFlowScenario {
  const location = useLocation();
  const pathname = location.pathname;
  const match = pathname.match(/^\/flow\/([^/]+)$/);
  const matchedSegment = match ? decodeURIComponent(match[1]) : null;
  const scenarioId =
    matchedSegment && !STATIC_FLOW_ROUTES.has(matchedSegment)
      ? matchedSegment
      : null;
  const searchStr =
    typeof (location as { searchStr?: string }).searchStr === 'string'
      ? (location as { searchStr?: string }).searchStr!
      : typeof window !== 'undefined'
        ? window.location.search
        : '';

  const searchParams = new URLSearchParams(searchStr);
  const testRunId = Number(searchParams.get('testRun'));
  const testWorkspace = searchParams.get('testWorkspace');

  return {
    scenarioId,
    ...(testWorkspace && /^(true|[1-9]\d*)$/.test(testWorkspace) ? { testWorkspace } : {}),
    scenarioName: searchParams.get('name'),
    ...(Number.isSafeInteger(testRunId) && testRunId > 0 && testRunId < Number.MAX_SAFE_INTEGER ? { testRunId } : {}),
    isFlowRoot: pathname === '/flow' || pathname === '/flow/',
    isFlowScenarioRoute: Boolean(scenarioId),
  };
}
