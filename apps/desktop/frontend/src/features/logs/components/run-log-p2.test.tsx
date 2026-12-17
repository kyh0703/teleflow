import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { chooseOption } from '@/test/choose-option';
import { RunLogSidebar } from './run-log-sidebar';
import * as navigation from '../store/run-log-store';

const mocks = vi.hoisted(() => ({ locale: 'en' as 'en' | 'ko', list: vi.fn(), get: vi.fn(), series: vi.fn(), search: vi.fn(), compare: vi.fn(), query: vi.fn(), raw: vi.fn(), find: vi.fn(), on: vi.fn(), calls: vi.fn() }));
vi.mock('../api', () => ({ logApi: { listRuns: mocks.list, getRun: mocks.get, getSeries: mocks.series, searchCalls: mocks.search, compareCalls: mocks.compare, queryEvents: mocks.query, getRawMessage: mocks.raw, findRunByTestRun: mocks.find, listCalls: mocks.calls } }));
vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...await importOriginal<typeof import('@wailsio/runtime')>(),
  Events: { On: mocks.on }, System: { IsDesktop: () => false },
}));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: mocks.locale, messages: getTranslations(mocks.locale) }) }));
const run = { id: 'new', scenarioId: 'scenario', scenarioName: 'New run', startedAt: 5000, finishedAt: 6000, outcome: 'completed', kind: 'test', eventCount: 0, dropped: 0, pinned: false };
const old = { ...run, id: 'old', scenarioName: 'Old run', startedAt: 1000, finishedAt: 2000 };
const call = { sipCallId: 'call-a', result: 'passed', fromUser: '100', toUser: '200', finalCode: 200, messages: 2, problems: 0 };
const pair = { key: 'changed-pair', base: call, other: { ...call, sipCallId: 'call-b', result: 'failed' }, changed: true, baseSteps: ['Caller · 100: sent INVITE', 'Caller · 100: received 200', 'Caller · 100: sent ACK'], otherSteps: ['Caller · 100: sent INVITE', 'Caller · 100: received 486', 'Caller · 100: sent BYE'], firstDifference: 1 };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.locale = 'en';
  navigation.useRunLogStore.setState({ request: null, revision: 0, comparison: null });
  mocks.list.mockResolvedValue({ runs: [run, old], next: 0 });
  mocks.get.mockImplementation(async (id) => id === 'old' ? old : run);
  mocks.series.mockResolvedValue({ pool: [], rtp: [] });
  mocks.calls.mockResolvedValue({ calls: [] });
  mocks.search.mockResolvedValue({ hits: [{ run, call }], next: 'cursor' });
  mocks.compare.mockResolvedValue({ baseRunId: 'old', otherRunId: 'new', total: 2, changed: 1, truncated: true, pairs: [{ ...pair, key: 'unchanged', changed: false }, pair] });
  mocks.query.mockResolvedValue({ events: [], next: 0 });
  mocks.find.mockImplementation(async (id) => id === 7 ? old : run);
  mocks.on.mockReturnValue(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
async function select() { fireEvent.click(await screen.findByRole('button', { name: /New run/ })); }
async function compare() {
  render(<RunLogSidebar />);
  await select();
  fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  expect(await screen.findByRole('combobox', { name: 'Base run' })).toHaveTextContent('Old run');
  fireEvent.click(screen.getByRole('button', { name: /Compare metrics/ }));
  return screen.findByRole('dialog');
}
it('renders stored pool and RTP charts in Metrics', async () => {
  mocks.series.mockResolvedValue({ pool: [{ poolId: 'pool', elapsedMs: 1000, cps: 4, targetCps: 5, started: 10, active: 3, peakActive: 4, failed: 1, final: true }], rtp: [{ at: 5000, windows: 2, received: 99, lost: 1, lossPercent: 1, jitterMs: 2, mos: 4.2, minMos: 4 }] });
  render(<RunLogSidebar />); await select();
  fireEvent.click(screen.getByRole('tab', { name: 'Metrics' }));
  expect(await screen.findByRole('img', { name: 'RTP loss (%)' })).toBeVisible();
  expect(screen.getByRole('img', { name: 'RTP jitter (ms)' })).toBeVisible();
  expect(screen.getByRole('img', { name: 'RTP MOS' })).toBeVisible();
  expect(screen.getByRole('img', { name: 'Measured CPS' })).toBeVisible();
  expect(screen.getByText('Minimum MOS: 4.00', { exact: true })).toBeVisible();
});
it('formats every RTP chart time in English when the browser default is Korean', async () => {
  const originalFormat = Date.prototype.toLocaleTimeString;
  vi.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(function (this: Date, locales, options) {
    return originalFormat.call(this, locales ?? 'ko', options);
  });
  const at = new Date(2026, 11, 10, 14, 42, 32).getTime();
  mocks.series.mockResolvedValue({ pool: [], rtp: [{ at, windows: 1, received: 99, lost: 1, lossPercent: 1, jitterMs: 2, mos: 4.2, minMos: 4 }] });
  render(<RunLogSidebar />); await select();
  fireEvent.click(screen.getByRole('tab', { name: 'Metrics' }));
  for (const name of ['RTP loss (%)', 'RTP jitter (ms)', 'RTP MOS']) {
    const chart = await screen.findByRole('img', { name });
    expect(within(chart.closest('figure')!).getAllByText('2:42:32 PM')).toHaveLength(2);
  }
});

it.each([
  ['en', 'Search calls in all runs'],
  ['ko', '모든 실행의 통화 검색'],
] as const)('gives cross-run search an explicit accessible label in %s', async (locale, label) => {
  mocks.locale = locale;
  render(<RunLogSidebar />);
  const input = screen.getByLabelText(label);
  expect(input).toHaveAccessibleName(label);
  expect(input).toHaveAttribute('aria-label', label);
});
it('shows empty metrics and refetches when a running run finishes', async () => {
  const running = { ...run, outcome: 'running', finishedAt: 0 };
  mocks.list.mockResolvedValue({ runs: [running] }); mocks.get.mockResolvedValue(running);
  render(<RunLogSidebar />); await select(); fireEvent.click(screen.getByRole('tab', { name: 'Metrics' }));
  expect(await screen.findByText('No stored metrics for this run.')).toBeVisible();
  mocks.get.mockResolvedValue(run);
  await act(async () => mocks.on.mock.calls.find(([name]) => name === 'log:run-updated')![1]({ data: run }));
  await waitFor(() => expect(mocks.series).toHaveBeenCalledTimes(2));
});
it('refetches metrics after a failed load only when the operator retries', async () => {
  mocks.series.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ pool: [], rtp: [] });
  render(<RunLogSidebar />); await select();
  fireEvent.click(screen.getByRole('tab', { name: 'Metrics' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('offline');
  fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No stored metrics for this run.')).toBeVisible();
  expect(mocks.series).toHaveBeenCalledTimes(2);
});
it('debounces cross-run search, rejects short queries, pages and opens the matching SIP call', async () => {
  render(<RunLogSidebar />); await screen.findByText('New run'); vi.useFakeTimers();
  const input = screen.getByLabelText('Search calls in all runs');
  fireEvent.change(input, { target: { value: ' a ' } });
  await act(async () => vi.advanceTimersByTime(300)); expect(mocks.search).not.toHaveBeenCalled();
  expect(screen.getByText(getTranslations('en').runLogs.callSearchHint)).toBeVisible();
  fireEvent.change(input, { target: { value: 'call' } });
  await act(async () => vi.advanceTimersByTime(200)); expect(mocks.search).not.toHaveBeenCalled();
  await act(async () => {
    vi.advanceTimersByTime(100);
    vi.useRealTimers();
  });
  expect(await screen.findByText('call-a')).toBeVisible();
  mocks.search.mockResolvedValue({ hits: [{ run: old, call: { ...call, sipCallId: 'call-old' } }], next: '' });
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(await screen.findByText('call-old')).toBeVisible();
  expect(mocks.search).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'call', before: 'cursor' }));
  fireEvent.click(screen.getByText('call-a'));
  expect(await screen.findByLabelText('SIP Call-ID')).toHaveValue('call-a');
});
it('keeps the scoped search after inspecting a hit and restores run filters when clearing it', async () => {
  mocks.search.mockImplementation(async ({ scenarioId, result }) => ({
    hits: scenarioId === 'scenario' && result === 'failed'
      ? [{ run, call: { ...call, result: 'failed', sipCallId: 'busy-here' } }]
      : [{ run: old, call }],
  }));
  render(<RunLogSidebar scenarioId="scenario" />);
  fireEvent.click(screen.getByLabelText('Current scenario only'));
  fireEvent.click(screen.getByRole('button', { name: 'Pinned runs only' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' 100 ' } });
  await chooseOption(screen.getByRole('combobox', { name: 'Call result' }), 'Failed');
  fireEvent.click(await screen.findByText('busy-here'));
  expect(await screen.findByLabelText('SIP Call-ID')).toHaveValue('busy-here');
  fireEvent.click(screen.getByRole('button', { name: 'Back to runs' }));
  expect(screen.getByRole('searchbox')).toHaveValue(' 100 ');
  expect(screen.getByRole('combobox', { name: 'Call result' })).toHaveTextContent('Failed');
  expect(await screen.findByText('busy-here')).toBeVisible();
  expect(screen.queryByText('Old run')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(screen.getByRole('searchbox')).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Pinned runs only' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('Current scenario only')).toBeChecked();
});
it('shows the matched registration endpoint and opens that SIP trace in the matching run', async () => {
  mocks.locale = 'ko';
  mocks.search.mockResolvedValue({ hits: [{ run: old, call: { ...call, sipCallId: 'reg-1' }, method: 'REGISTER', matchedEndpoint: '192.0.2.5:5060' }] });
  render(<RunLogSidebar />);
  fireEvent.change(screen.getByRole('searchbox', { name: getTranslations('ko').runLogs.allCallSearch }), { target: { value: '192.0.2.5' } });
  const hit = await screen.findByRole('button', { name: /reg-1/ });
  expect(hit).toHaveTextContent('REGISTER');
  expect(hit).toHaveTextContent('192.0.2.5:5060');
  fireEvent.click(hit);
  expect(await screen.findByLabelText('SIP Call-ID')).toHaveValue('reg-1');
  expect(mocks.query).toHaveBeenCalledWith('old', expect.objectContaining({ sipOnly: true, sipCallId: 'reg-1' }));
});
it('restarts result filtering from page one and retries a failed page without losing earlier hits', async () => {
  const copy = getTranslations('en').runLogs;
  render(<RunLogSidebar />);
  fireEvent.change(screen.getByLabelText(copy.allCallSearch), { target: { value: '5060' } });
  expect(await screen.findByText('call-a')).toBeVisible();
  mocks.search.mockResolvedValueOnce({ hits: [{ run, call: { ...call, sipCallId: 'busy', result: 'failed' } }], next: 'failed-cursor' });
  await chooseOption(screen.getByRole('combobox', { name: copy.callResult }), copy.failed);
  expect(await screen.findByText('busy')).toBeVisible();
  expect(screen.queryByText('call-a')).toBeNull();
  expect(mocks.search).toHaveBeenLastCalledWith(expect.objectContaining({ query: '5060', result: 'failed' }));
  expect(mocks.search.mock.lastCall![0].before).toBeUndefined();
  mocks.search.mockRejectedValueOnce(new Error('run log storage unavailable'));
  fireEvent.click(screen.getByRole('button', { name: copy.loadMore }));
  expect(await screen.findByRole('alert')).toHaveTextContent(copy.storageUnavailable);
  mocks.search.mockResolvedValueOnce({ hits: [{ run: old, call: { ...call, sipCallId: 'declined', result: 'failed' } }] });
  fireEvent.click(screen.getByRole('button', { name: copy.retry }));
  expect(await screen.findByText('declined')).toBeVisible();
  expect(screen.getByText('busy')).toBeVisible();
  expect(mocks.search).toHaveBeenLastCalledWith(expect.objectContaining({ result: 'failed', before: 'failed-cursor' }));
});
it('resolves history test IDs before comparing saved runs', async () => {
  await navigation.compareRunLogs({ baseTestRunId: 7, otherTestRunId: 8 });
  expect(mocks.find.mock.calls).toEqual([[7], [8]]);
  expect(navigation.useRunLogStore.getState()).toMatchObject({ comparison: { baseRunId: 'old', otherRunId: 'new' } });
});
it('suggests the newest earlier finished run with the same test name across desk IDs and pages', async () => {
  const current = { ...run, scenarioId: 'desk-current' };
  const renamed = { ...current, id: 'renamed', startedAt: 4000, scenarioName: 'Renamed' };
  const previous = { ...old, scenarioName: 'New run', scenarioId: 'desk-previous', outcome: 'failed' };
  mocks.list.mockImplementation(async ({ before, scenarioId }) => {
    if (!before) return { runs: [current] };
    if (scenarioId) return { runs: [] };
    if (before === 3000) return { runs: [previous, { ...previous, id: 'oldest', startedAt: 500, outcome: 'stopped' }] };
    return {
      runs: [
        { ...current, id: 'active', startedAt: 4500, outcome: 'running', finishedAt: 0 },
        renamed,
        { ...old, id: 'other', startedAt: 3000, scenarioName: 'Unrelated' },
      ],
      next: 3000,
    };
  });
  mocks.get.mockImplementation(async id => id === renamed.id ? renamed : current);
  render(<RunLogSidebar />);
  await select();
  fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  const picker = await screen.findByRole('combobox', { name: 'Base run' });
  await waitFor(() => expect(picker).toHaveTextContent(/New run.*Failed/));
  await chooseOption(picker, /Renamed/);
  fireEvent.click(screen.getByRole('button', { name: /Compare metrics/ }));
  await waitFor(() => expect(mocks.compare).toHaveBeenCalledWith('renamed', 'new', { changedOnly: true }));
});

it('explains how to compare when no earlier run has finished', async () => {
  mocks.locale = 'ko';
  mocks.list.mockResolvedValue({ runs: [run, { ...old, outcome: 'running' }, { ...run, id: 'later', scenarioName: 'Later', startedAt: 7000 }] });
  render(<RunLogSidebar />);
  await select();
  fireEvent.click(screen.getByRole('button', { name: '비교' }));
  expect(await screen.findByText(/다시 실행/)).toBeVisible();
  expect(screen.queryByRole('combobox', { name: '기준 실행' })).toBeNull();
});

function readings(table: HTMLElement, name: string | RegExp) {
  const row = within(table).getByRole('rowheader', { name }).closest('tr')!;
  return within(row).getAllByRole('cell').map(cell => cell.textContent);
}

it('compares final pool measurements independently of the SIP filter when opened directly from the desk', async () => {
  const pool = { poolId: 'a', final: true, loadMeasured: true, invites: 10, resolved: 10, answered: 8, failed: 2, timedOut: 0,
    pddMs: 250, pddSamples: 3, lossPercent: 2, jitterMs: 6, rtpSamples: 8, oneWay: 0 };
  mocks.series.mockImplementation(async id => ({
    pool: (id === 'old' ? [
      { ...pool, final: false, invites: 4, pddMs: 999 },
      pool,
      { ...pool, poolId: 'b', invites: 2, resolved: 2, answered: 1, failed: 1, pddMs: 50, pddSamples: 1, rtpSamples: 0 },
    ] : [{ ...pool, answered: 9, failed: 1, pddMs: 0, pddSamples: 0, jitterMs: 7, lossPercent: 0, oneWay: 1 }])
      .map(telemetry => ({ poolId: telemetry.poolId, final: telemetry.final, telemetry })),
    rtp: [],
  }));
  mocks.compare.mockResolvedValue({ total: 1, changed: 0, pairs: [] });
  await navigation.compareRunLogs({ baseRunId: old.id, otherRunId: run.id });
  render(<RunLogSidebar />);
  const dialog = within(await screen.findByRole('dialog'));
  const table = await dialog.findByRole('table', { name: 'Run comparison' });
  expect(readings(table, 'Call attempts')).toEqual(['12', '10', '-2']);
  expect(readings(table, /Answered/)).toEqual(['9', '9', '0']);
  expect(readings(table, 'ASR')).toEqual(['75%', '90%', '+15 pp']);
  expect(readings(table, /PDD/)).toEqual(['200 ms', '—', '—']);
  expect(readings(table, /RTP loss/)).toEqual(['2%', '0%', '-2 pp']);
  expect(readings(table, /RTP jitter/)).toEqual(['6 ms', '7 ms', '+1 ms']);
  expect(readings(table, /One-way/)).toEqual(['0', '1', '+1']);
  expect(readings(table, /Failed/)).toEqual(['3', '1', '-2']);
  expect(await dialog.findByText(/No SIP ladder changes/)).toBeVisible();
  mocks.compare.mockResolvedValue({ total: 1, changed: 0, pairs: [{ ...pair, changed: false }] });
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Changed only' }));
  const base = within(await dialog.findByRole('region', { name: 'Base run' }));
  fireEvent.click(base.getByRole('button', { name: 'Open in run logs' }));
  expect(await screen.findByLabelText('SIP Call-ID')).toHaveValue('call-a');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mocks.query).toHaveBeenCalledWith('old', expect.objectContaining({ sipCallId: 'call-a' }));
});

it('uses all saved calls for an unmetered run without treating a successful CANCEL as an answer', async () => {
  mocks.locale = 'ko';
  mocks.calls.mockImplementation(async (id, { after }) => {
    if (id === 'old') return { calls: [] };
    return after ? { calls: [{ ...call, sipCallId: 'cancel', finalCode: 487 }, { ...call, sipCallId: 'busy', result: 'failed', finalCode: 486 }] }
      : { calls: [call], next: 'older' };
  });
  mocks.series.mockImplementation(async id => ({
    pool: [],
    rtp: id === 'old' ? [] : [{ at: 5200, windows: 1, received: 99, lost: 1, lossPercent: 1, jitterMs: null }],
  }));
  await navigation.compareRunLogs({ baseTestRunId: 7, otherTestRunId: 8 });
  render(<RunLogSidebar />);
  const table = await screen.findByRole('table', { name: '실행 결과 비교' });
  expect(readings(table, '발신 시도')).toEqual(['—', '3', '—']);
  expect(readings(table, /응답/)).toEqual(['—', '1', '—']);
  expect(readings(table, /실패/)).toEqual(['—', '1', '—']);
  expect(readings(table, /RTP 손실/)).toEqual(['—', '1%', '—']);
  expect(readings(table, /RTP 지터/)).toEqual(['—', '—', '—']);
  expect(readings(table, /단방향/)).toEqual(['—', '—', '—']);
});

it('keeps measured zeroes from the saved verdict even if matching ladders are unavailable', async () => {
  mocks.get.mockImplementation(async id => id === 'old' ? old : {
    ...run, outcome: 'failed', failure: { passed: false, execution: 'completed', checks: [], gates: [],
      metrics: { attempted: 4, answered: 0, asr: 0, p95: 350, rtp: { lossPercent: null, jitterMs: null } } },
  });
  mocks.compare.mockRejectedValue(new Error('Call index unavailable'));
  await navigation.compareRunLogs({ baseRunId: old.id, otherRunId: run.id });
  render(<RunLogSidebar />);
  const dialog = within(await screen.findByRole('dialog'));
  const table = await dialog.findByRole('table', { name: 'Run comparison' });
  expect(readings(table, 'Call attempts')).toEqual(['—', '4', '—']);
  expect(readings(table, /Answered/)).toEqual(['—', '0', '—']);
  expect(readings(table, 'ASR')).toEqual(['—', '0%', '—']);
  expect(readings(table, /PDD/)).toEqual(['—', '—', '—']);
  expect(await dialog.findByRole('alert')).toHaveTextContent('Call index unavailable');
});

it('keeps the available side and offers a retry instead of reporting a failed measurement lookup as empty', async () => {
  mocks.series.mockImplementation(async id => {
    if (id === 'old') throw new Error('Reading series failed');
    return { pool: [], rtp: [] };
  });
  await navigation.compareRunLogs({ baseRunId: old.id, otherRunId: run.id });
  render(<RunLogSidebar />);
  const dialog = within(await screen.findByRole('dialog'));
  expect(await dialog.findByRole('alert')).toHaveTextContent('Reading series failed');
  expect(dialog.queryByText(/No call or RTP measurements/)).toBeNull();
  expect(await dialog.findByText('Caller · 100: received 486')).toBeVisible();
  mocks.series.mockResolvedValue({ pool: [], rtp: [{ at: 1200, windows: 1, received: 50, lost: 0, lossPercent: 0, jitterMs: 1 }] });
  fireEvent.click(dialog.getByRole('button', { name: 'Retry' }));
  expect(readings(await dialog.findByRole('table', { name: 'Run comparison' }), /RTP loss/)).toEqual(['0%', '—', '—']);
});

it('does not turn default pool fields into zero RTP readings or an ASR with no resolved calls', async () => {
  const base = { poolId: 'caller', final: true, loadMeasured: true, invites: 2, resolved: 0, answered: 0,
    pddMs: 0, pddSamples: 0, oneWay: 0, rtpSamples: 0, lossPercent: 0, jitterMs: 0, failed: 0 };
  mocks.series.mockImplementation(async id => ({
    pool: [{ poolId: 'caller', final: true, telemetry: id === 'old' ? base : {
      ...base, resolved: 1, answered: 1, oneWay: 1, pddSamples: 1,
    } }],
    rtp: [],
  }));
  await navigation.compareRunLogs({ baseRunId: old.id, otherRunId: run.id });
  render(<RunLogSidebar />);
  const table = await screen.findByRole('table', { name: 'Run comparison' });
  expect(readings(table, 'ASR')).toEqual(['—', '100%', '—']);
  expect(readings(table, /PDD/)).toEqual(['—', '0 ms', '—']);
  expect(readings(table, /RTP loss/)).toEqual(['—', '—', '—']);
  expect(readings(table, /RTP jitter/)).toEqual(['—', '—', '—']);
  expect(readings(table, /One-way/)).toEqual(['—', '1', '—']);
});

it('retries missing test history links and distinguishes absent measurements from unchanged calls', async () => {
  mocks.find.mockResolvedValueOnce(null);
  mocks.compare.mockResolvedValue({ total: 0, changed: 0, pairs: [] });
  await navigation.compareRunLogs({ baseTestRunId: 7, otherTestRunId: 8 });
  render(<RunLogSidebar />);
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('alert')).toHaveTextContent(/could not be found/);
  fireEvent.click(dialog.getByRole('button', { name: 'Retry' }));
  expect(await dialog.findByText(/No call or RTP measurements/)).toBeVisible();
  expect(await dialog.findByText(/No saved calls/)).toBeVisible();
  expect(dialog.queryByRole('table')).toBeNull();
});
it('defaults the base to the newest older finished run and selects the first changed pair', async () => {
  const dialog = await compare();
  expect(await within(dialog).findByRole('button', { name: /changed-pair/ })).toHaveAttribute('aria-pressed', 'true');
  expect(mocks.compare).toHaveBeenLastCalledWith('old', 'new', { changedOnly: true });
  expect(await within(dialog).findByText('Caller · 100: received 486')).toHaveAttribute('data-different', 'true');
  expect(within(dialog).getByText('Caller · 100: sent BYE')).toHaveAttribute('data-different', 'true');
  expect(within(dialog).getAllByText('Caller · 100: sent INVITE')[0]).not.toHaveAttribute('data-different', 'true');
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Changed only' }));
  await waitFor(() => expect(mocks.compare).toHaveBeenLastCalledWith('old', 'new', { changedOnly: false }));
  expect(mocks.query).toHaveBeenCalledWith('old', expect.objectContaining({ sipCallId: 'call-a' }));
  expect(mocks.query).toHaveBeenCalledWith('new', expect.objectContaining({ sipCallId: 'call-b' }));
});
it('keeps raw SIP bodies scoped to their run when compared events share a sequence', async () => {
  mocks.query.mockImplementation(async (runId) => {
    const callId = runId === 'old' ? 'call-a' : 'call-b';
    return { events: [{
      sequence: 7, timestamp: runId === 'old' ? 1500 : 5500, kind: 'sip', level: 'info', source: 'sip',
      nodeId: 'dial', instanceId: 'caller', instanceLabel: '100', callId, message: 'SIP sent INVITE',
      sipMessage: { direction: 'sent', messageType: 'request', method: 'INVITE', callId, from: '100', to: '200', hasRaw: true },
    }], next: 0 };
  });
  mocks.raw.mockImplementation(async (runId) => runId === 'old'
    ? 'INVITE sip:200@base.example SIP/2.0\r\nCall-ID: call-a'
    : 'INVITE sip:200@other.example SIP/2.0\r\nCall-ID: call-b');
  const dialog = await compare();
  const copy = getTranslations('en').runLogs;
  const base = within(await within(dialog).findByRole('region', { name: copy.baseRun }));
  const other = within(await within(dialog).findByRole('region', { name: copy.otherRun }));
  fireEvent.click(await base.findByRole('button', { name: 'INVITE raw SIP message' }));
  await waitFor(() => expect(base.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('INVITE sip:200@base.example'));
  expect(mocks.raw).not.toHaveBeenCalledWith('new', 7);
  fireEvent.click(await other.findByRole('button', { name: 'INVITE raw SIP message' }));
  await waitFor(() => expect(other.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('INVITE sip:200@other.example'));
  expect(base.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('INVITE sip:200@base.example');
});
it('explains a missing comparison side', async () => {
  mocks.compare.mockResolvedValue({ total: 1, changed: 1, pairs: [{ ...pair, base: null, baseSteps: [] }] });
  const dialog = await compare();
  expect(await within(dialog).findByText('No matching call in this run')).toBeVisible();
});
it('shows backend comparison errors', async () => {
  mocks.compare.mockRejectedValue(new Error('Cannot compare a running run'));
  const dialog = await compare();
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Cannot compare a running run');
});

it('tells the user when a long call ladder is clipped in the comparison', async () => {
  mocks.compare.mockResolvedValue({ total: 1, changed: 1, pairs: [{ ...pair, stepsTruncated: true }] });
  const dialog = await compare();
  expect(await within(dialog).findByText(getTranslations('en').runLogs.stepsTruncated)).toBeInTheDocument();
});
