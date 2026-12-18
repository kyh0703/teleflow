import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { ScenarioTestHistory } from './scenario-test-history';
import { Page } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { useRunLogStore } from '@/features/logs/store/run-log-store';
import * as settings from '@/features/settings/store/app-settings-store';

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

vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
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

function metricCells(table: HTMLElement, name: RegExp) {
  const row = within(table).getByRole('row', { name });
  return within(row).getAllByRole('cell').map((cell) => cell.textContent);
}

it('compares actual INVITE rates over each pool lifetime, not the last sample or scenario duration', async () => {
  const pool = { poolId: 'trunk', final: true, loadMeasured: true, targetCps: 50, planned: 40, cps: 12 };
  const page = Page.createFrom({
    runs: [{
      id: 8, scenarioId: 'lab', startedAt: 10000, finishedAt: 20000,
      verdict: { execution: 'completed', passed: false, metrics: {
        attempted: 35, answered: 28, asr: 80, p95: 245, rtp: { lossPercent: 1.25, jitterMs: 7, mos: 4.1 },
        pools: [{ ...pool, elapsedMs: 4000, started: 32, failed: 6, invites: 30, answered: 24, inviteCps: 0,
          codes: { 200: 24, 486: 4, 503: 2 }, lastFailedCallId: 'rejected@lab' }],
      } },
    }],
    pinnedBaseline: {
      id: 2, scenarioId: 'lab', startedAt: 1000, finishedAt: 6000,
      verdict: { execution: 'completed', passed: true, metrics: {
        attempted: 20, answered: 18, asr: 90, p95: 220, rtp: { lossPercent: 0, jitterMs: 3, mos: 4.3 },
        pools: [{ ...pool, elapsedMs: 2000, started: 22, failed: 2, invites: 20, answered: 18, inviteCps: 3,
          codes: { 200: 18, 486: 2 } }],
      } },
    },
  });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);

  const summary = await screen.findByRole('table', { name: 'Run comparison' });
  expect(metricCells(summary, /Call attempts/)).toEqual(['20', '35', '+15']);
  expect(metricCells(summary, /Answered/)).toEqual(['18', '28', '+10']);
  expect(metricCells(summary, /ASR/)).toEqual(['90%', '80%', '-10 pp']);
  expect(metricCells(summary, /Packet loss/)).toEqual(['0%', '1.25%', '+1.25 pp']);
  expect(metricCells(summary, /Peak jitter/)).toEqual(['3 ms', '7 ms', '+4 ms']);
  expect(metricCells(summary, /MOS/)).toEqual(['4.3', '4.1', '-0.2']);

  const load = screen.getByRole('table', { name: /Pool load.*trunk/ });
  expect(metricCells(load, /Average INVITE CPS/)).toEqual(['10', '7.5', '-2.5']);
  expect(metricCells(load, /INVITE CPS.*last sample/)).toEqual(['3', '0', '-3']);
  expect(metricCells(load, /Failed/)).toEqual(['2', '6', '+4']);
  expect(metricCells(load, /SIP 486/)).toEqual(['2', '4', '+2']);
  expect(metricCells(load, /SIP 503/)).toEqual(['0', '2', '+2']);

  fireEvent.click(screen.getByRole('button', { name: /Swap/ }));
  expect(metricCells(load, /Average INVITE CPS/)).toEqual(['7.5', '10', '+2.5']);
  fireEvent.click(screen.getByRole('button', { name: /rejected@lab/ }));
  expect(useRunLogStore.getState().request).toEqual({ testRunId: 8, sipCallId: 'rejected@lab' });
});

it('matches pools by ID and keeps legacy counters, zero measurements and unknown rates distinct', async () => {
  const pool = { poolId: 'shared', final: true, planned: 20, elapsedMs: 2000, started: 10 };
  const page = Page.createFrom({ runs: [
    { id: 3, finishedAt: 3000, verdict: { execution: 'completed', passed: true, metrics: { pools: [
      { ...pool, loadMeasured: true, invites: 0, inviteCps: 0 },
      { ...pool, poolId: 'new', loadMeasured: true, elapsedMs: 0, invites: 5, codes: { 200: 5 } },
    ] } } },
    { id: 2, finishedAt: 2000, verdict: { execution: 'completed', passed: true, metrics: { pools: [
      { ...pool, poolId: 'different', loadMeasured: true, invites: 40, codes: { 200: 40 } },
      { ...pool, started: 8, loadMeasured: false, invites: 0, inviteCps: 0, codes: {} },
    ] } } },
    { id: 1, finishedAt: 1000, verdict: { execution: 'completed', passed: true, metrics: {
      pools: [{ ...pool, loadMeasured: true, invites: 5, inviteCps: 1 }],
    } } },
  ] });
  const locale = vi.spyOn(settings, 'useAppLocale').mockReturnValue('ko');
  try {
    render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
    const shared = await screen.findByRole('table', { name: /풀 부하.*shared/ });
    expect(metricCells(shared, /평균 INVITE CPS/)).toEqual(['—', '0', '—']);
    expect(metricCells(shared, /^시작 /)).toEqual(['8', '10', '+2']);
    await chooseOption(screen.getByRole('combobox', { name: '기준 실행' }), /^#1 ·/);
    expect(metricCells(shared, /평균 INVITE CPS/)).toEqual(['2.5', '0', '-2.5']);
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Pool' }), { key: 'n' });
    const added = screen.getByRole('table', { name: /풀 부하.*new/ });
    expect(metricCells(added, /평균 INVITE CPS/)).toEqual(['—', '—', '—']);
    expect(metricCells(added, /SIP 200/)).toEqual(['—', '5', '—']);
  } finally {
    locale.mockRestore();
  }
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
  await chooseOption(screen.getByRole('combobox', { name: 'Baseline run' }), /^#1 ·/);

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
  expect(screen.getByRole('combobox', { name: 'Baseline run' })).toHaveTextContent(/^#1 ·/);
  expect(screen.getByRole('button', { name: 'Pin selected run as baseline' })).toBeDisabled();

  await chooseOption(screen.getByRole('combobox', { name: 'Baseline run' }), /^#30 ·/);
  await chooseOption(screen.getByRole('combobox', { name: 'Selected run' }), /^#1 ·/);
  expect(screen.getByRole('row', { name: /p95.*200.*52/ })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Unpin baseline' }));

  expect(await screen.findByText('No pinned baseline')).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Selected run' })).toHaveTextContent(/^#31 ·/);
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

it('opens saved evidence for the failing receiver, even when two legs share a Call-ID', async () => {
  const page = Page.createFrom({ runs: [
    { id: 8, finishedAt: 8000, verdict: { execution: 'completed', passed: false,
      checks: [{ method: 'INVITE', code: 486, observedCodes: [486], passed: true }],
      callChecks: [{ rule: 'LINK a -> b BY CALL-ID AUDIO', passed: false, calls: 1, passedCalls: 0,
        failures: [{ callId: 'shared-id', instance: 'a', step: 'RX "b"', reason: 'Connected audio failed' }],
        links: [{ outboundCallId: 'shared-id', outboundInstance: 'a', inboundCallId: 'shared-id', inboundInstance: 'Receiver B', passed: false,
          outboundAudio: { status: 'audible', windows: 1, audioPackets: 22, nonSilentPackets: 15 },
          inboundAudio: { status: 'silent', windows: 1, audioPackets: 28, nonSilentPackets: 0 } }],
      }],
    } },
    { id: 7, finishedAt: 7000, verdict: { execution: 'completed', passed: true } },
    { id: 6, finishedAt: 6000, verdict: { execution: 'stopped', passed: false, checks: [{ method: 'INVITE', code: 200, passed: false }] } },
    { id: 5, finishedAt: 5000, verdict: { execution: 'completed', passed: true, checks: [{ method: 'INVITE', code: 486, observedCodes: [486], passed: true }] } },
  ] });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
  const panel = await screen.findByRole('region', { name: 'Failure diagnosis' });
  expect(panel).toHaveTextContent(/silent/i);
  expect(panel).toHaveTextContent(/0.*28/);
  expect(panel).toHaveTextContent('Receiver B');
  expect(panel).toHaveTextContent(/mute/i);
  expect(panel).not.toHaveTextContent(/486|busy|15.*22/i);
  expect(within(panel).queryByRole('button', { name: 'SIP trace' })).not.toBeInTheDocument();
  fireEvent.click(within(panel).getByRole('button', { name: 'Open in run logs' }));
  expect(useRunLogStore.getState().request).toEqual({ testRunId: 8, sipCallId: 'shared-id' });
  for (const run of [/^#6 ·/, /^#5 ·/]) {
    await chooseOption(screen.getByRole('combobox', { name: 'Selected run' }), run);
    expect(screen.queryByRole('region', { name: 'Failure diagnosis' })).not.toBeInTheDocument();
  }
});

it('distinguishes a measured delay from an unverified interval and missing media coverage', async () => {
  const page = Page.createFrom({ runs: [{ id: 2, finishedAt: 2000, verdict: {
    execution: 'completed', passed: false,
    metrics: { rtp: { windows: 3, lossWindows: 1, received: 70, lossPercent: 0 } },
    gates: [{ metric: 'loss', operator: '<=', limit: 1, actual: 0, passed: false }],
    callChecks: [{ rule: 'CALL TX INVITE -> RX INVITE=200 <= 500ms', passed: false, calls: 2, passedCalls: 0,
      failures: [
        { callId: 'late', instance: 'Alice', step: 'RX INVITE=200', observed: 'RX INVITE=200', elapsedMs: 625, limitMs: 500 },
        { callId: 'no-clocks', instance: 'Bob', step: 'RX INVITE=200', observed: 'RX INVITE=200', limitMs: 500 },
      ],
    }],
  } }] });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
  const panel = await screen.findByRole('region', { name: 'Failure diagnosis' });
  expect(panel).toHaveTextContent('625 ms');
  expect(panel).toHaveTextContent('500 ms');
  fireEvent.click(within(panel).getByText(/More findings/));
  expect(within(panel).getByText(/could not be verified/i)).toBeVisible();
  expect(panel).toHaveTextContent('no-clocks');
  expect(panel).toHaveTextContent('1/3 eligible RTP windows');
  expect(panel).toHaveTextContent('0%');
  expect(panel).not.toHaveTextContent(/congestion/i);
});

it('ties an exceeded protocol threshold to a stored message without rendering its example', async () => {
  const page = Page.createFrom({ runs: [{ id: 8, finishedAt: 8000, verdict: {
    execution: 'completed', passed: false, metrics: { sipMessages: 4, sipProblems: 2 },
    gates: [{ metric: 'problems', operator: '<=', limit: 0, actual: 2, passed: false }],
    protocolChecks: [{ direction: 'received', message: '200 (INVITE)', count: 2, callId: 'p1', instance: 'trunk',
      problem: 'Via: no branch parameter', example: 'authorization=secret-value' }],
  } }] });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
  const panel = await screen.findByRole('region', { name: 'Failure diagnosis' });
  expect(panel).toHaveTextContent('200 (INVITE)');
  expect(panel).toHaveTextContent(/Via/);
  expect(panel).toHaveTextContent('trunk');
  expect(panel).not.toHaveTextContent('secret-value');
  fireEvent.click(within(panel).getByRole('button', { name: 'Open in run logs' }));
  expect(useRunLogStore.getState().request).toEqual({ testRunId: 8, sipCallId: 'p1' });
});

it('shows a Korean DTMF deadline without treating an unrelated passed INFO response as a failure', async () => {
  const page = Page.createFrom({ runs: [{ id: 8, finishedAt: 8000, verdict: {
    execution: 'failed', passed: false, error: 'instance ivr: receive DTMF (rtp): context deadline exceeded',
    checks: [{ method: 'INFO', code: 200, observedCodes: [200], passed: true }],
  } }] });
  const locale = vi.spyOn(settings, 'useAppLocale').mockReturnValue('ko');
  try {
    render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
    const panel = await screen.findByRole('region', { name: '실패 진단' });
    expect(panel).toHaveTextContent('시간 초과');
    expect(panel).toHaveTextContent('DTMF');
    expect(panel).toHaveTextContent('telephone-event');
    expect(panel).not.toHaveTextContent(/INFO 200|context deadline exceeded/);
  } finally {
    locale.mockRestore();
  }
});

it.each([
  { codes: [] as number[], expected: /return path/i },
  { codes: [100, 180], expected: /provisional/i },
  { codes: [401, 407], expected: /realm/i },
  { codes: [401, 403], expected: /permissions/i },
  { codes: [200], expected: /scenario branch/i },
])('uses only the recorded response codes $codes and does not infer a call or a timeout', async ({ codes, expected }) => {
  const page = Page.createFrom({ runs: [{ id: 8, finishedAt: 8000, verdict: {
    execution: 'completed', passed: false,
    checks: [{ method: 'INVITE', code: 486, observedCodes: codes, passed: false, reason: 'timeout' }],
  } }] });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
  const panel = await screen.findByRole('region', { name: 'Failure diagnosis' });
  expect(panel).toHaveTextContent('INVITE 486');
  expect(panel).toHaveTextContent(expected);
  expect(panel).not.toHaveTextContent(/did not complete in time/i);
  expect(within(panel).queryByRole('button', { name: 'Open in run logs' })).not.toBeInTheDocument();
});

it.each([
  { status: 'no-rtp', windows: 2, diagnosis: /NAT mapping/i },
  { status: 'not-measured', windows: 0, diagnosis: /receive window/i },
  { status: 'unsupported-codec', windows: 1, diagnosis: /SDP audio codecs/i },
])('explains $status from measured call evidence rather than a reason string', async ({ status, windows, diagnosis }) => {
  const page = Page.createFrom({ runs: [{ id: 8, finishedAt: 8000, verdict: {
    execution: 'completed', passed: false,
    callChecks: [{ rule: 'CALL TX INVITE -> RX INVITE=200 -> TX ACK -> RX AUDIO', passed: false, calls: 1, passedCalls: 0,
      failures: [{ step: 'RX AUDIO', callId: 'audio-test', instance: 'caller', reason: 'busy' }],
      audio: [{ callId: 'audio-test', instance: 'caller', audio: { status, windows, audioPackets: 0, nonSilentPackets: 0 } }],
    }],
  } }] });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
  const panel = await screen.findByRole('region', { name: 'Failure diagnosis' });
  expect(panel).toHaveTextContent(diagnosis);
  expect(panel).not.toHaveTextContent(/busy|call waiting/i);
  if (!windows) expect(panel).not.toHaveTextContent(/0 audio packets|NAT mapping/i);
});

it('does not diagnose a rejected PRACK as late just because the reply has a timestamp', async () => {
  const page = Page.createFrom({ runs: [{ id: 9, finishedAt: 9000, verdict: {
    execution: 'completed', passed: false,
    callChecks: [{ rule: 'PRACK RX INVITE=183 ON caller <= 500ms', passed: false, calls: 1, passedCalls: 0,
      failures: [{ step: 'Reliable INVITE 183 / PRACK', callId: 'early', instance: 'caller', elapsedMs: 50, limitMs: 500 }],
      pracks: [{ status: 'rejected', callId: 'early', instance: 'caller', provisionalCode: 183, prackCode: 481, elapsedMs: 50, limitMs: 500 }],
    }],
  } }] });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
  const panel = await screen.findByRole('region', { name: 'Failure diagnosis' });
  expect(panel).toHaveTextContent(/PRACK rejected/i);
  expect(panel).toHaveTextContent('481');
  expect(panel).toHaveTextContent('RAck');
  expect(panel).not.toHaveTextContent(/exceeded/i);
});

it('identifies a missing dialog instead of assuming a DTMF mode mismatch', async () => {
  const page = Page.createFrom({ runs: [{ id: 9, finishedAt: 9000, verdict: {
    execution: 'failed', passed: false, error: 'instance caller: no active dialog for SendDTMF',
  } }] });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
  const panel = await screen.findByRole('region', { name: 'Failure diagnosis' });
  expect(panel).toHaveTextContent('DTMF');
  expect(panel).toHaveTextContent('ACK');
  expect(panel).not.toHaveTextContent('telephone-event');
});

it('does not turn unrelated execution text or a non-gating warning into a cause', async () => {
  const page = Page.createFrom({ runs: [{ id: 8, finishedAt: 8000, verdict: {
    execution: 'failed', passed: false, error: 'instance timeout-dtmf: credentials=password',
    metrics: { sipMessages: 2, sipProblems: 1 },
    gates: [{ metric: 'problems', operator: '<=', limit: 1, actual: 1, passed: true }],
    protocolChecks: [{ message: 'INVITE', problem: 'Via: no branch parameter', count: 1, callId: 'warning' }],
  } }] });
  render(<I18nProvider><ScenarioTestHistory scenarioId="lab" listRuns={async () => page} /></I18nProvider>);
  const panel = await screen.findByRole('region', { name: 'Failure diagnosis' });
  expect(panel).toHaveTextContent(/does not identify the cause/i);
  expect(panel).not.toHaveTextContent(/password|telephone-event|warning|Via|deadline/);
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
