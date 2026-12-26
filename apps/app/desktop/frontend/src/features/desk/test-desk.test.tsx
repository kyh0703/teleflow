import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { useSuiteRunStore } from '@/features/scenario/store/suite-run-store';
import { AppSidebar } from '@/layouts/app-sidebar';
import type * as App from '../../../bindings/teleflow/apps/app/desktop/app';
import { TestDesk } from './test-desk';

const suiteMocks = vi.hoisted(() => ({
  run: vi.fn(),
  stop: vi.fn(),
  on: vi.fn((_name: string, _listener: (event: { data: unknown }) => void) => () => {}),
}));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  RunScenarioTestSuite: suiteMocks.run,
  StopScenarioTestSuite: suiteMocks.stop,
}));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', async (original) => ({
  ...(await original<typeof App>()),
  ListRegisterProfiles: vi.fn().mockResolvedValue([]),
  GetRegisterSelection: vi.fn().mockResolvedValue({ defaultProfileId: '', pins: {} }),
}));
vi.mock('@wailsio/runtime', async (original) => ({
  ...await original<typeof import('@wailsio/runtime')>(),
  Events: { ...(await original<typeof import('@wailsio/runtime')>()).Events, On: suiteMocks.on, Off: vi.fn() },
}));

vi.mock('@tanstack/react-router', async (original) => ({
  ...await original<typeof import('@tanstack/react-router')>(),
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  useLocation: () => ({ pathname: '/flow/soak' }),
  useNavigate: () => vi.fn(),
}));

vi.mock('./configuration-library', () => ({
  ConfigurationLibrary: () => <div>Configurations</div>,
  useConfigurations: () => ({ current: '', entries: [], save: vi.fn(), setCurrent: vi.fn() }),
}));

vi.mock('@/features/soak/soak-panel', () => ({
  SoakPanel: () => <div>Soak</div>,
  useSoakActive: () => false,
}));

vi.mock('@/features/phone/phone-workspace', () => ({ PhoneWorkspace: () => <div>Phone</div> }));
vi.mock('./desk-setup', () => ({ DeskSetup: () => <div>Desk setup</div> }));
vi.mock('@/features/execution/hooks/use-built-in-checks', () => ({ useBuiltInChecks: () => new Map() }));
vi.mock('@/features/execution/hooks/use-test-schedule', () => ({
  testWorkKey: ['scenario-test'],
  useTestSchedule: () => false,
}));
vi.mock('@/features/workspaces/initialize', () => ({
  workspaceQuery: { queryKey: ['workspace'], queryFn: async () => ({ activeId: 'lab', workspaces: [{ id: 'lab', name: 'Lab', production: false }] }) },
}));
vi.mock('@/features/settings/store/app-settings-store', async (original) => {
  const store = await original<typeof import('@/features/settings/store/app-settings-store')>();
  return { ...store, usePbxInstances: () => [] };
});
vi.mock('@/features/scenario/hooks/use-scenario-api', () => ({
  useScenarioApi: () => ({
    listScenarios: vi.fn().mockResolvedValue([]),
    loadScenario: vi.fn().mockResolvedValue({ id: 'scenario-1', name: 'Alpha', flow_data: '{"nodes":[],"edges":[]}', flow_sha256: 'flow-digest' }),
  }),
}));
vi.mock('./preflight', () => ({ DeskPreflight: () => <div>Preflight</div> }));
vi.mock('@/features/scenario/components/scenario-inspector', () => ({ RouteSummary: () => null }));
vi.mock('@/features/scenario/components/scenario-outline', () => ({ describeScenario: () => [] }));
vi.mock('@/features/scenario/builder/components/properties/pool-performance-fields', () => ({ PoolPerformanceFields: () => null }));

const { actions } = useExecutionStore.getState();

describe('TestDesk external scenario monitor', () => {
  beforeEach(() => {
    actions.reset();
    suiteMocks.run.mockReset();
    suiteMocks.stop.mockReset().mockResolvedValue(undefined);
    suiteMocks.on.mockClear();
    useExecutionStore.setState({ status: 'idle', activeScenarioId: null, logRunId: undefined });
    useSuiteRunStore.setState({ run: null, error: '' });
  });

  it('shows a suite started outside the desk, stops it from the desk and keeps its results', async () => {
    const pending = Promise.withResolvers<{ suiteId: string; stopped: boolean; results: unknown[] }>();
    suiteMocks.run.mockReturnValueOnce(pending.promise);
    const running = useSuiteRunStore.getState().start({
      savedSuiteId: '',
      scenarios: [{ id: 'scenario-1', name: 'Alpha' }],
      prepare: async () => [{ scenarioId: 'scenario-1', expectations: ['INVITE=200'], gate: '' }],
    });
    const { rerender } = render(<QueryClientProvider client={queryClient}><I18nProvider><AppSidebar /></I18nProvider></QueryClientProvider>);
    const load = screen.getByRole('button', { name: 'Performance testing' });
    expect(within(load).getByRole('status', { name: 'Running' })).toBeVisible();

    rerender(<QueryClientProvider client={queryClient}><I18nProvider><TestDesk /></I18nProvider></QueryClientProvider>);
    const monitor = await screen.findByRole('region', { name: 'Test suite' });
    expect(within(monitor).getByText('Running suite…')).toBeVisible();
    expect(within(monitor).getByRole('row', { name: /Alpha/ })).toHaveTextContent('Queued');
    const listener = suiteMocks.on.mock.calls.find(([name]) => name === 'scenario:suite-step')?.[1];
    await vi.waitFor(() => expect(suiteMocks.run).toHaveBeenCalled());
    const suiteId = suiteMocks.run.mock.calls[0]?.[0];
    act(() => listener?.({ data: { suiteId, index: 0, step: { scenarioId: 'scenario-1', state: 'running' } } }));
    expect(within(monitor).getByRole('row', { name: /Alpha/ })).toHaveTextContent('Running');
    const subscription = suiteMocks.on.mock.results[suiteMocks.on.mock.calls.findIndex(([name]) => name === 'scenario:suite-step')]?.value;
    expect(subscription).toBeTypeOf('function');

    fireEvent.click(within(monitor).getByRole('button', { name: 'Stop suite' }));
    expect(suiteMocks.stop).toHaveBeenCalledWith(suiteId);
    expect(await within(monitor).findByRole('button', { name: 'Stop suite' })).toBeDisabled();
    await act(async () => pending.resolve({ suiteId, stopped: true, results: [{ scenarioId: 'scenario-1', state: 'stopped' }] }));
    await running;
    expect(await within(monitor).findByText('Suite stopped')).toBeVisible();
    expect(within(monitor).getByRole('row', { name: /Alpha/ })).toHaveTextContent('Stopped');
    await act(async () => {
      fireEvent.click(within(monitor).getByRole('button', { name: 'Run again' }));
    });
    await vi.waitFor(() => expect(suiteMocks.run).toHaveBeenCalledTimes(2));
  });

  it('shows the live monitor for a scenario launched outside the desk and keeps logs after stop', async () => {
    act(() => {
      actions.syncEngineRunningState(true, 'scenario-2');
      useExecutionStore.setState({ logRunId: 'run-ext' });
      actions.addActionLog({
        timestamp: 1000, instanceId: 'phone-1', nodeId: 'call', source: 'sip', level: 'info',
        message: 'SIP sent INVITE', sipMessage: { direction: 'sent', method: 'INVITE', callId: 'call-1', raw: 'INVITE' },
      });
    });
    const { rerender } = render(<QueryClientProvider client={queryClient}><I18nProvider><TestDesk /></I18nProvider></QueryClientProvider>);
    const region = await screen.findByRole('region', { name: 'Execution monitor' });
    expect(region).toBeVisible();

    act(() => {
      actions.syncEngineRunningState(false, null, undefined, { recordLastResult: false, clearInspection: true });
    });
    rerender(<QueryClientProvider client={queryClient}><I18nProvider><TestDesk /></I18nProvider></QueryClientProvider>);
    expect(screen.getByRole('region', { name: 'Execution monitor' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'INVITE raw SIP message' })).toBeVisible();
  });
});
