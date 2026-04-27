import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCurrentFlowScenario } from './use-current-flow-scenario';

const routeState = vi.hoisted(() => ({
  pathname: '/flow/scenario-1',
  searchStr: '',
}));

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({
    pathname: routeState.pathname,
    searchStr: routeState.searchStr,
  }),
}));

describe('useCurrentFlowScenario', () => {
  beforeEach(() => {
    routeState.pathname = '/flow/scenario-1';
    routeState.searchStr = '';
  });

  it('returns scenario state for /flow/$id routes', () => {
    routeState.pathname = '/flow/scenario-1';
    routeState.searchStr = '?name=Scenario%201';

    const { result } = renderHook(() => useCurrentFlowScenario());

    expect(result.current).toEqual({
      scenarioId: 'scenario-1',
      scenarioName: 'Scenario 1',
      isFlowRoot: false,
      isFlowScenarioRoute: true,
    });
  });

  it('does not treat /flow/notices as a scenario route', () => {
    routeState.pathname = '/flow/notices';

    const { result } = renderHook(() => useCurrentFlowScenario());

    expect(result.current).toEqual({
      scenarioId: null,
      scenarioName: null,
      isFlowRoot: false,
      isFlowScenarioRoute: false,
    });
  });
});
