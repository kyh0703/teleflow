import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { ScenarioTestHistory } from './scenario-test-history';
import { Page } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { useRunLogStore } from '@/features/logs/store/run-log-store';

vi.mock('@/features/logs/api', () => ({ logApi: { findRunByTestRun: async (id: number) => ({ id: `saved-${id}` }) } }));

it('compares SIP ladders using baseline and current history IDs', async () => {
  const page = Page.createFrom({ runs: [8, 7].map((id) => ({
    id, scenarioId: 'lab', startedAt: id * 1000, finishedAt: id * 1000 + 900,
    verdict: { execution: 'completed', passed: true, metrics: {}, checks: [], gates: [] },
  })) });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Compare SIP ladders' }));
  await vi.waitFor(() => expect(useRunLogStore.getState()).toMatchObject({
    comparison: { baseRunId: 'saved-7', otherRunId: 'saved-8' },
  }));
});

vi.mock('../../../../bindings/teleflow/apps/desktop/app', () => ({
  SetScenarioTestBaseline: vi.fn().mockResolvedValue(undefined),
}));

it('opens logs for the selected history run rather than the comparison baseline', async () => {
  const page = Page.createFrom({ runs: [
    { id: 8, scenarioId: 'lab', finishedAt: 8000, verdict: { execution: 'completed', passed: true, metrics: {}, checks: [], gates: [] } },
    { id: 7, scenarioId: 'lab', finishedAt: 7000, verdict: { execution: 'completed', passed: true, metrics: {}, checks: [], gates: [] } },
  ] });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Open run logs' }));
  expect(useRunLogStore.getState().request).toEqual({ testRunId: 8 });
});

it('defaults to the latest two runs and compares with an older paged result', async () => {
  const fixture = (id: number, p95: number, revision: string) => ({
    id, scenarioId: 'lab', startedAt: id * 1000, finishedAt: id * 1000 + 900, revision,
    verdict: { passed: true, execution: 'completed', metrics: { p95 }, checks: [], gates: [] },
  });
  const listRuns = vi.fn()
    .mockResolvedValueOnce(Page.createFrom({ runs: [fixture(3, 148, 'a'), fixture(2, 100, 'a')], nextBefore: 2 }))
    .mockResolvedValueOnce(Page.createFrom({ runs: [fixture(1, 130, 'different')], nextBefore: 0 }));
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={listRuns} /></I18nProvider>);

  const row = await screen.findByRole('row', { name: /p95.*100.*148/ });
  expect(within(row).getByText('+48 ms')).toBeVisible();
  expect(screen.queryByText(/Scenario or test conditions changed/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Load older runs' }));
  const baseline = screen.getByRole('combobox', { name: 'Baseline run' });
  await within(baseline).findByRole('option', { name: /#1 ·/ });
  fireEvent.change(baseline, { target: { value: '1' } });

  expect(screen.getByText('+18 ms')).toBeVisible();
  expect(screen.getByText(/Scenario or test conditions changed/)).toBeVisible();
  expect(listRuns.mock.calls).toEqual([['lab', 0], ['lab', 2]]);
});

it('uses an off-page pinned run and keeps comparison visible when unpinning it as the selected run', async () => {
  const fixture = (id: number, p95: number, passed: boolean) => ({
    id, scenarioId: 'lab', startedAt: id * 1000, finishedAt: id * 1000 + 900, revision: 'a',
    verdict: { passed, execution: 'completed', metrics: { p95 }, checks: [], gates: [] },
  });
  const listRuns = vi.fn().mockResolvedValue(Page.createFrom({
    runs: [fixture(31, 180, false), fixture(30, 200, false)],
    pinnedBaseline: fixture(1, 52, true),
    nextBefore: 30,
  }));
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={listRuns} /></I18nProvider>);

  const row = await screen.findByRole('row', { name: /p95.*52.*180/ });
  expect(within(row).getByText('+128 ms')).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Baseline run' })).toHaveValue('1');
  expect(screen.getByRole('button', { name: 'Pin selected run as baseline' })).toBeDisabled();

  fireEvent.change(screen.getByRole('combobox', { name: 'Baseline run' }), { target: { value: '30' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Selected run' }), { target: { value: '1' } });
  expect(screen.getByRole('row', { name: /p95.*200.*52/ })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Unpin baseline' }));

  expect(await screen.findByText('No pinned baseline')).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Selected run' })).toHaveValue('31');
  expect(screen.getByRole('row', { name: /p95.*200.*180/ })).toBeVisible();
});

it('shows saved call rules and failure evidence when comparing against older history', async () => {
  const current = Page.createFrom({
    runs: [
      {
        id: 2, scenarioId: 'lab', startedAt: 2000, finishedAt: 3000, revision: 'a',
        verdict: { passed: false, execution: 'completed', metrics: {}, checks: [], gates: [], callChecks: [{
          rule: 'CALL TX INVITE -> RX INVITE=200 <= 500ms -> TX ACK',
          passed: false, calls: 1, passedCalls: 0,
          failures: [{
            callId: 'stored-call', instance: 'trunk-4', step: 'RX INVITE=200',
            elapsedMs: 620, limitMs: 500, reason: 'Response arrived too late',
          }],
        }] },
      },
      {
        id: 1, scenarioId: 'lab', startedAt: 1000, finishedAt: 1800, revision: 'a',
        verdict: { passed: true, execution: 'completed', metrics: {}, checks: [], gates: [] },
      },
    ],
  });
  const listRuns = vi.fn().mockResolvedValue(current);
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={listRuns} /></I18nProvider>);

  fireEvent.click(await screen.findByText('Checks and thresholds'));
  expect(screen.getByText(/Scenario or test conditions changed/)).toBeVisible();
  expect(screen.getByText('CALL TX INVITE -> RX INVITE=200 <= 500ms -> TX ACK')).toBeVisible();
  expect(screen.getByText('stored-call')).toBeVisible();
  expect(screen.getByText('Response arrived too late')).toBeVisible();
  expect(screen.getByText('620 ms')).toBeVisible();
});

it('shows the paired legs, actual destination and zero elapsed time in a saved failed LINK check', async () => {
  const page = Page.createFrom({
    runs: [{
      id: 1, scenarioId: 'lab', startedAt: 1000, finishedAt: 1800, revision: 'a',
      verdict: { passed: false, execution: 'completed', metrics: {}, checks: [], gates: [], callChecks: [{
        rule: 'LINK "Caller A" -> "Receiver B" BY TOKEN TO 4002',
        passed: false, calls: 1, passedCalls: 0,
        failures: [{
          callId: 'outbound-id', instance: 'Caller A', step: 'TO 4002', reason: 'Unexpected Request-URI user',
        }],
        links: [{
          outboundCallId: 'outbound-id', outboundInstance: 'Caller A',
          inboundCallId: 'inbound-id', inboundInstance: 'Receiver B',
          target: '4003', elapsedMs: 0, passed: false,
        }],
      }] },
    }],
  });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);

  fireEvent.click(await screen.findByText('Checks and thresholds'));
  const evidence = within(screen.getByRole('list', { name: 'Link samples' }));
  expect(evidence.getByText('outbound-id')).toBeVisible();
  expect(evidence.getByText('inbound-id')).toBeVisible();
  expect(evidence.getByText('4003')).toBeVisible();
  expect(evidence.getByText('0 ms')).toBeVisible();
});

it('shows post-resume evidence from a saved LINK check', async () => {
  const page = Page.createFrom({
    runs: [{
      id: 1, scenarioId: 'lab', startedAt: 1000, finishedAt: 1800, revision: 'a',
      verdict: { passed: false, execution: 'completed', metrics: {}, checks: [], gates: [], callChecks: [{
        rule: 'LINK caller -> receiver BY TOKEN TO 200 RESUME-AUDIO',
        passed: false, calls: 1, passedCalls: 0,
        links: [{
          outboundCallId: 'caller-dialog', outboundInstance: 'caller',
          inboundCallId: 'receiver-dialog', inboundInstance: 'receiver',
          target: '200', passed: false,
          outboundResume: { status: 'not-resumed', holdOffer: 'sendonly', holdAnswer: 'recvonly' },
        }],
      }] },
    }],
  });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);

  fireEvent.click(await screen.findByText('Checks and thresholds'));
  const evidence = within(screen.getByRole('list', { name: 'Link samples' }));
  const caller = evidence.getByText('Resume audio to outbound leg (receiver → caller):').parentElement;
  expect(caller).toHaveTextContent('Resume not confirmed');
  expect(caller).toHaveTextContent('Hold SDP (offer / answer): sendonly / recvonly');
  expect(caller).not.toHaveTextContent('Resume SDP');
});

it('preserves an unobserved NAT mapping and unmeasured audio when opening a saved run', async () => {
  const page = Page.createFrom({
    runs: [{
      id: 1, scenarioId: 'lab', startedAt: 1000, finishedAt: 1800, revision: 'a',
      verdict: { passed: false, execution: 'completed', metrics: {}, checks: [], gates: [], callChecks: [{
        rule: 'LINK caller -> receiver BY TOKEN TO 4200 NAT',
        passed: false, calls: 1, passedCalls: 0, failures: [],
        nats: [{
          outboundCallId: 'unproven-out', outboundInstance: 'caller', inboundInstance: 'receiver',
          status: 'translation-unproven', passed: false,
          registration: { callId: 'register-dialog', sentBy: '10.0.0.7:5060', status: 'unobserved' },
        }],
      }] },
    }],
  });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);

  fireEvent.click(await screen.findByText('Checks and thresholds'));
  const evidence = within(screen.getByRole('list', { name: 'NAT samples' }));
  expect(evidence.getByText('NAT translation not proven')).toBeVisible();
  expect(evidence.getByText('Receiver REGISTER:').parentElement).toHaveTextContent('Mapping comparison inconclusive');
  expect(evidence.getByText('Via sent-by:').parentElement).toHaveTextContent('10.0.0.7:5060');
  expect(evidence.queryByText('Local UDP socket:')).not.toBeInTheDocument();
  const audio = evidence.getByText('Audio to inbound leg (caller → receiver):').parentElement;
  expect(audio).toHaveTextContent('Unexpected RTP packets: Not measured');
  expect(audio).not.toHaveTextContent('Unexpected RTP source:');
});

it.each([
  { baselineMessages: 8, currentMessages: 9, baselineProblems: 3, currentProblems: 5, expected: ['3', '5', '+2'] },
  { baselineMessages: 8, currentMessages: 9, baselineProblems: 2, currentProblems: 0, expected: ['2', '0', '-2'] },
  { baselineMessages: 0, currentMessages: 9, baselineProblems: 0, currentProblems: 1, expected: ['—', '1', '—'] },
  { baselineMessages: 8, currentMessages: 0, baselineProblems: 1, currentProblems: 0, expected: ['1', '—', '—'] },
  { baselineMessages: undefined, currentMessages: undefined, baselineProblems: undefined, currentProblems: undefined, expected: ['—', '—', '—'] },
])('compares measured SIP problems without treating missing measurements as zero: $expected', async ({ baselineMessages, currentMessages, baselineProblems, currentProblems, expected }) => {
  const fixture = (id: number, sipMessages?: number, sipProblems?: number) => ({
    id, scenarioId: 'lab', startedAt: id * 1000, finishedAt: id * 1000 + 500, revision: 'a',
    verdict: { passed: true, execution: 'completed', metrics: { sipMessages, sipProblems }, checks: [], gates: [] },
  });
  const page = Page.createFrom({ runs: [fixture(2, currentMessages, currentProblems), fixture(1, baselineMessages, baselineProblems)] });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);

  const row = await screen.findByRole('row', { name: /SIP\/SDP problems/ });
  expect(within(row).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(expected);
});
