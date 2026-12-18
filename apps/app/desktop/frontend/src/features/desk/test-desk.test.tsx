import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { TestDesk } from './test-desk';

vi.mock('@tanstack/react-router', async (original) => ({
  ...await original<typeof import('@tanstack/react-router')>(),
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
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
  useScenarioApi: () => ({ listScenarios: vi.fn().mockResolvedValue([]), loadScenario: vi.fn() }),
}));
vi.mock('./preflight', () => ({ DeskPreflight: () => <div>Preflight</div> }));
vi.mock('@/features/scenario/components/scenario-inspector', () => ({ RouteSummary: () => null }));
vi.mock('@/features/scenario/components/scenario-outline', () => ({ describeScenario: () => [] }));
vi.mock('@/features/scenario/builder/components/properties/pool-performance-fields', () => ({ PoolPerformanceFields: () => null }));

const { actions } = useExecutionStore.getState();

describe('TestDesk external scenario monitor', () => {
  beforeEach(() => {
    actions.reset();
    useExecutionStore.setState({ status: 'idle', activeScenarioId: null, logRunId: undefined });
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
