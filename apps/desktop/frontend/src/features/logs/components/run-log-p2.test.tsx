import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { RunLogSidebar } from './run-log-sidebar';
import * as navigation from '../store/run-log-store';

const mocks = vi.hoisted(() => ({ locale: 'en' as 'en' | 'ko', list: vi.fn(), get: vi.fn(), series: vi.fn(), search: vi.fn(), compare: vi.fn(), query: vi.fn(), find: vi.fn(), on: vi.fn() }));
vi.mock('../api', () => ({ logApi: { listRuns: mocks.list, getRun: mocks.get, getSeries: mocks.series, searchCalls: mocks.search, compareCalls: mocks.compare, queryEvents: mocks.query, findRunByTestRun: mocks.find, listCalls: async () => ({ calls: [] }) } }));
vi.mock('@wailsio/runtime', () => ({ Events: { On: mocks.on } }));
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
  expect(await screen.findByRole('combobox', { name: 'Base run' })).toHaveValue('old');
  fireEvent.click(screen.getByRole('button', { name: 'Compare SIP ladders' }));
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
it('debounces cross-run search, rejects short queries, pages and opens the matching SIP call', async () => {
  render(<RunLogSidebar />); await screen.findByText('New run'); vi.useFakeTimers();
  const input = screen.getByLabelText('Search calls in all runs');
  fireEvent.change(input, { target: { value: ' a ' } });
  await act(async () => vi.advanceTimersByTime(300)); expect(mocks.search).not.toHaveBeenCalled();
  expect(screen.getByText('Enter at least 2 characters (Call-ID or number).')).toBeVisible();
  fireEvent.change(input, { target: { value: 'call' } });
  await act(async () => vi.advanceTimersByTime(200)); expect(mocks.search).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTime(100)); vi.useRealTimers();
  expect(await screen.findByText('call-a')).toBeVisible();
  mocks.search.mockResolvedValue({ hits: [{ run: old, call: { ...call, sipCallId: 'call-old' } }], next: '' });
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(await screen.findByText('call-old')).toBeVisible();
  expect(mocks.search).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'call', before: 'cursor' }));
  fireEvent.click(screen.getByText('call-a'));
  expect(await screen.findByLabelText('SIP Call-ID')).toHaveValue('call-a');
});
it('resolves history test IDs before comparing saved runs', async () => {
  await navigation.compareRunLogs({ baseTestRunId: 7, otherTestRunId: 8 });
  expect(mocks.find.mock.calls).toEqual([[7], [8]]);
  expect(navigation.useRunLogStore.getState()).toMatchObject({ comparison: { baseRunId: 'old', otherRunId: 'new' } });
});
it('defaults the base to the newest older finished run and selects the first changed pair', async () => {
  const dialog = await compare();
  expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ scenarioId: 'scenario' }));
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
