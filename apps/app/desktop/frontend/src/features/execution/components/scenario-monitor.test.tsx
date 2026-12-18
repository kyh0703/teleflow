import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useExecutionStore } from '../store/execution-store';
import { useRunLogStore } from '@/features/logs/store/run-log-store';
import { I18nProvider } from '@/lib/i18n/provider';
import { ScenarioMonitor } from './scenario-monitor';

const mocks = vi.hoisted(() => ({
  stop: vi.fn<() => Promise<void>>(),
}));

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  StopScenario: mocks.stop,
}));

const { actions } = useExecutionStore.getState();

describe('ScenarioMonitor', () => {
  beforeEach(() => {
    actions.reset();
    useExecutionStore.setState({ status: 'idle', activeScenarioId: null, logRunId: undefined });
    useRunLogStore.setState({ request: null });
    mocks.stop.mockReset().mockResolvedValue(undefined);
  });

  it('shows live node progress and SIP traffic for an external scenario run', () => {
    act(() => {
      actions.syncEngineRunningState(true, 'scenario-2');
      useExecutionStore.setState({ logRunId: 'run-ext' });
      actions.addActionLog({
        timestamp: 1000, instanceId: 'phone-1', nodeId: 'call', source: 'sip', level: 'info',
        message: 'SIP sent INVITE', sipMessage: { direction: 'sent', method: 'INVITE', callId: 'call-1', raw: 'INVITE' },
      });
      actions.updateNodeState({ nodeId: 'call', previousState: 'pending', newState: 'running', timestamp: 1000 });
    });
    render(<ScenarioMonitor scenarioId="scenario-2" scenarioName="External call" running onBack={vi.fn()} />, { wrapper: I18nProvider });

    const region = screen.getByRole('region', { name: 'Execution monitor' });
    expect(within(region).getByText('External call')).toBeVisible();
    expect(within(region).getByRole('heading', { name: 'Node progress' })).toBeVisible();
    expect(within(region).getByRole('button', { name: 'INVITE raw SIP message' })).toBeVisible();
    expect(within(region).getByRole('status')).toHaveTextContent('Running');
  });

  it('stops the external run and keeps retained logs inspectable after stop', async () => {
    act(() => {
      actions.syncEngineRunningState(true, 'scenario-2');
      useExecutionStore.setState({ logRunId: 'run-ext' });
      actions.addActionLog({
        timestamp: 1000, instanceId: 'phone-1', nodeId: 'call', source: 'sip', level: 'info',
        message: 'SIP sent INVITE', sipMessage: { direction: 'sent', method: 'INVITE', callId: 'call-1', raw: 'INVITE' },
      });
    });
    const { rerender } = render(
      <ScenarioMonitor scenarioId="scenario-2" scenarioName="External call" running onBack={vi.fn()} />,
      { wrapper: I18nProvider },
    );

    fireEvent.click(screen.getByRole('button', { name: /Stop/ }));
    expect(mocks.stop).toHaveBeenCalledTimes(1);

    act(() => {
      actions.syncEngineRunningState(false, null, undefined, { recordLastResult: false, clearInspection: true });
    });
    rerender(<ScenarioMonitor scenarioId="scenario-2" scenarioName="External call" running={false} onBack={vi.fn()} />);

    expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'INVITE raw SIP message' })).toBeVisible();
    const logs = screen.getByRole('button', { name: /Logs/ });
    fireEvent.click(logs);
    await waitFor(() => expect(useRunLogStore.getState().request).toEqual({ runId: 'run-ext' }));
  });

  it('surfaces a failed run reason and returns to setup', () => {
    const onBack = vi.fn();
    act(() => {
      actions.syncEngineRunningState(true, 'scenario-2');
      actions.syncEngineRunningState(false, null, undefined, { clearInspection: false });
      useExecutionStore.setState({ status: 'failed', scenarioError: 'call setup failed' });
    });
    render(<ScenarioMonitor scenarioId="scenario-2" running={false} onBack={onBack} />, { wrapper: I18nProvider });

    expect(screen.getByRole('alert')).toHaveTextContent('call setup failed');
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
