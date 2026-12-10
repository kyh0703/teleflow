import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type * as WailsRuntime from '@wailsio/runtime';
import { I18nProvider } from '@/lib/i18n/provider';
import { useRunLogStore } from '@/features/logs/store/run-log-store';
import { Outcome } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { ScenarioTestWorkspace } from './scenario-test-workspace';

vi.mock('../hooks/use-built-in-checks', () => ({ useBuiltInChecks: () => new Map([['lab', 'INVITE=200']]) }));
vi.mock('@wailsio/runtime', async (original) => ({ ...await original<typeof WailsRuntime>(), Events: { On: () => () => {} } }));
beforeEach(() => useRunLogStore.setState({ request: null, revision: 0 }));

it('opens stored run logs from the result header and each failure, protocol, and response Call-ID', async () => {
  const outcome = Outcome.createFrom({
    logRunId: 'saved-log', testRunId: 9, historyError: '',
    result: {
      execution: 'completed', passed: false,
      metrics: { sipMessages: 4, sipProblems: 1 },
      checks: [{ method: 'INVITE', code: 200, passed: false, observedCodes: [486] }],
      evidence: { INVITE: [{ callId: 'response-call', code: 486, reason: 'Busy', direction: 'received' }] },
      callChecks: [{ rule: 'CALL TX INVITE -> RX INVITE=200', passed: false, calls: 1, passedCalls: 0,
        failures: [{ callId: 'failure-call', instance: 'Caller', step: 'RX INVITE=200', reason: 'Busy' }] }],
      protocolChecks: [{ callId: 'protocol-call', direction: 'received', message: '486 INVITE', problem: 'Missing Via', count: 1 }],
    },
  });
  render(<I18nProvider><ScenarioTestWorkspace open scenarioId="lab" scenarioName="Lab" loadProfile={[]} engineRunning={false} canStop={false}
    listRuns={async () => ({ runs: [], nextBefore: 0, pinnedBaseline: null })} onRun={async () => outcome} onStop={async () => {}} onExport={async () => ''} onBack={() => {}} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
  await screen.findByRole('button', { name: 'Open run logs' });
  fireEvent.click(screen.getByRole('button', { name: 'Test results' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Open run logs' }));
  expect(useRunLogStore.getState().request).toEqual({ runId: 'saved-log' });
  for (const callId of ['failure-call', 'protocol-call', 'response-call']) {
    const sample = screen.getByText(callId).closest('li')!;
    fireEvent.click(within(sample).getByRole('button', { name: 'Open in run logs' }));
    expect(useRunLogStore.getState().request).toEqual({ runId: 'saved-log', sipCallId: callId });
  }
});

it('passes the log run ID to the saved HTML report', async () => {
  const outcome = Outcome.createFrom({ logRunId: 'saved-log', testRunId: 9, historyError: '', result: { execution: 'completed', passed: true, metrics: {}, checks: [] } });
  const onExport = vi.fn(async () => '/tmp/report.html');
  render(<I18nProvider><ScenarioTestWorkspace open scenarioId="lab" scenarioName="Lab" loadProfile={[]} engineRunning={false} canStop={false}
    listRuns={async () => ({ runs: [], nextBefore: 0, pinnedBaseline: null })} onRun={async () => outcome} onStop={async () => {}} onExport={onExport} onBack={() => {}} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save HTML report' }));
  await vi.waitFor(() => expect(onExport).toHaveBeenCalledWith('Lab', 'saved-log', expect.objectContaining({ passed: true })));
});
