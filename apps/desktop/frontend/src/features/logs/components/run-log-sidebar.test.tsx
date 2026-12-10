import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { RunLogSidebar } from './run-log-sidebar';
import { openRunLog, refreshRunLogs, useRunLogStore } from '../store/run-log-store';

const mocks = vi.hoisted(() => ({
  list: vi.fn(), get: vi.fn(), query: vi.fn(), calls: vi.fn(), find: vi.fn(), raw: vi.fn(), export: vi.fn(), pin: vi.fn(), delete: vi.fn(),
  confirm: vi.fn(), toast: vi.fn(), on: vi.fn(), off: vi.fn(), copy: vi.fn(),
}));
vi.mock('../api', () => ({ logApi: { listRuns: mocks.list, getRun: mocks.get, listCalls: mocks.calls, findRunByTestRun: mocks.find, queryEvents: mocks.query, getRawMessage: mocks.raw, exportRun: mocks.export, setPinned: mocks.pin, deleteRun: mocks.delete } }));
vi.mock('@wailsio/runtime', () => ({ Events: { On: mocks.on } }));
vi.mock('@/components/modal/confirm-modal', () => ({ showConfirmModal: mocks.confirm }));
vi.mock('sonner', () => ({ toast: { success: mocks.toast, error: mocks.toast } }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: 'en', messages: getTranslations('en') }) }));

const run = { id: 'run-1', kind: 'test', scenarioId: 'scenario-1', scenarioName: 'Registration', startedAt: 1000, finishedAt: 3000, outcome: 'completed', eventCount: 4, dropped: 2, pinned: false };
const event = { sequence: 7, timestamp: 1500, kind: 'sip', level: 'info', source: 'sip', nodeId: 'node-1', instanceId: 'inst-1', instanceLabel: 'Alice', callId: 'call-1', message: 'SIP sent INVITE', sipMessage: { direction: 'sent', messageType: 'request', method: 'INVITE', callId: 'call-1', from: 'Alice', to: 'Bob', hasRaw: true } };

beforeEach(() => {
  vi.clearAllMocks();
  useRunLogStore.setState({ request: null, revision: 0 });
  mocks.list.mockResolvedValue({ runs: [run], next: 900 });
  mocks.get.mockResolvedValue(run);
  mocks.query.mockResolvedValue({ events: [event], next: 0 });
  mocks.calls.mockResolvedValue({ calls: [], next: '', pending: false });
  mocks.find.mockResolvedValue(run);
  mocks.raw.mockResolvedValue('INVITE sip:Bob@example.com SIP/2.0\r\nCall-ID: call-1');
  mocks.export.mockResolvedValue('/tmp/run-1.zip');
  mocks.pin.mockResolvedValue(undefined);
  mocks.delete.mockResolvedValue(undefined);
  mocks.confirm.mockResolvedValue(true);
  mocks.on.mockReturnValue(mocks.off);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mocks.copy.mockResolvedValue(undefined) } });
});
afterEach(() => { vi.useRealTimers(); });

async function selectRun() {
  fireEvent.click(await screen.findByRole('button', { name: /Registration/ }));
  fireEvent.click(await screen.findByRole('tab', { name: 'Logs' }));
  await screen.findByText('SIP sent INVITE');
}

describe('RunLogSidebar', () => {
  it('clears the selected deleted run and reloads the list after storage is cleared', async () => {
    render(<RunLogSidebar />);
    await selectRun();
    mocks.list.mockResolvedValue({ runs: [], next: 0 });
    act(() => refreshRunLogs());
    expect(await screen.findByText('No saved runs yet.')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('does not duplicate final SIP events when opening Logs after a pending Calls run finishes', async () => {
    const running = { ...run, outcome: 'running', finishedAt: 0 };
    mocks.list.mockResolvedValue({ runs: [running], next: 0 });
    mocks.get.mockResolvedValue(running);
    mocks.calls.mockResolvedValue({ calls: [], pending: true });
    render(<RunLogSidebar />);
    fireEvent.click(await screen.findByRole('button', { name: /Registration/ }));
    await screen.findByText('Calls will be available when this run finishes.');
    mocks.get.mockResolvedValue(run);
    mocks.calls.mockResolvedValue({ calls: [], pending: false });
    const listener = mocks.on.mock.calls.find(([name]) => name === 'log:run-updated')?.[1];
    await act(async () => { listener({ data: run }); });
    fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));
    await screen.findByText('SIP sent INVITE');
    expect(screen.getAllByText('SIP sent INVITE')).toHaveLength(1);
  });

  it('opens an externally requested run and SIP Call-ID', async () => {
    render(<RunLogSidebar />);
    act(() => openRunLog({ runId: 'run-1', sipCallId: 'external-call' }));
    expect(await screen.findByLabelText('SIP Call-ID')).toHaveValue('external-call');
    expect(mocks.get).toHaveBeenCalledWith('run-1');
  });

  it('resolves a history test run to the saved run', async () => {
    render(<RunLogSidebar />);
    act(() => openRunLog({ testRunId: 42 }));
    expect(await screen.findByRole('tab', { name: 'Calls' })).toHaveAttribute('aria-selected', 'true');
    expect(mocks.find).toHaveBeenCalledWith(42);
  });

  it('explains when a requested history run has no saved logs', async () => {
    mocks.find.mockResolvedValue(null);
    render(<RunLogSidebar />);
    act(() => openRunLog({ testRunId: 99 }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The saved run could not be found');
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('opens Calls by default, filters and searches calls, pages by cursor, and opens their SIP ladder', async () => {
    mocks.calls.mockResolvedValue({ calls: [{ sipCallId: 'failed-call', result: 'failed', fromUser: '100', toUser: '200', finalCode: 486, reason: 'Busy Here', messages: 5, problems: 1 }], next: 'cursor-1' });
    render(<RunLogSidebar />);
    fireEvent.click(await screen.findByRole('button', { name: /Registration/ }));
    expect(await screen.findByRole('tab', { name: 'Calls' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('failed-call')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Call result'), { target: { value: 'failed' } });
    fireEvent.change(screen.getByLabelText('Search Call-ID or number'), { target: { value: '100' } });
    await waitFor(() => expect(mocks.calls).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ result: 'failed', query: '100' })));
    mocks.calls.mockResolvedValueOnce({ calls: [{ sipCallId: 'next-call', result: 'passed', messages: 3, problems: 0 }], next: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Load more calls' }));
    expect(await screen.findByText('next-call')).toBeInTheDocument();
    expect(mocks.calls).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ after: 'cursor-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'failed-call' }).closest('tr')!);
    expect(screen.getByRole('tab', { name: 'SIP' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('SIP Call-ID')).toHaveValue('failed-call');
  });

  it('shows pending calls and refreshes when the selected run finishes', async () => {
    const running = { ...run, outcome: 'running', finishedAt: 0 };
    mocks.list.mockResolvedValue({ runs: [running] });
    mocks.get.mockResolvedValue(running);
    mocks.calls.mockResolvedValue({ calls: [], pending: true });
    render(<RunLogSidebar />);
    fireEvent.click(await screen.findByRole('button', { name: /Registration/ }));
    expect(await screen.findByText('Calls will be available when this run finishes.')).toBeInTheDocument();
    mocks.calls.mockResolvedValue({ calls: [{ sipCallId: 'finished-call', result: 'passed', messages: 2, problems: 0 }] });
    mocks.get.mockResolvedValue(run);
    const listener = mocks.on.mock.calls.find(([name]) => name === 'log:run-updated')?.[1];
    await act(async () => { listener({ data: run }); });
    expect(await screen.findByText('finished-call')).toBeInTheDocument();
  });

  it('renders stored runs and paginates with the start-time cursor', async () => {
    render(<RunLogSidebar scenarioId="scenario-1" />);
    expect(await screen.findByRole('button', { name: /Registration/ })).toBeInTheDocument();
    expect(screen.getByText(/2 events not saved/)).toBeInTheDocument();
    mocks.list.mockResolvedValueOnce({ runs: [{ ...run, id: 'run-2', scenarioName: 'Older call', startedAt: 800 }], next: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Load more runs' }));
    expect(await screen.findByText('Older call')).toBeInTheDocument();
    expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ before: 900 }));
    fireEvent.change(screen.getByLabelText('Run outcome'), { target: { value: 'failed' } });
    fireEvent.click(screen.getByLabelText('Current scenario only'));
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'failed', scenarioId: 'scenario-1' })));
  });

  it.each([{ dropped: 0, droppedProtected: 3, total: 3 }, { dropped: 2, droppedProtected: 3, total: 5 }])('warns about all unsaved events including protected-message loss: $total', async ({ dropped, droppedProtected, total }) => {
    mocks.list.mockResolvedValue({ runs: [{ ...run, dropped, droppedProtected }], next: 0 });
    render(<RunLogSidebar />);
    expect(await screen.findByText(`${total} events not saved`)).toBeInTheDocument();
  });

  it('explains unavailable log storage instead of showing the raw runtime error', async () => {
    const unavailable = new Error('run log storage unavailable');
    unavailable.name = 'RuntimeError';
    mocks.list.mockRejectedValue(unavailable);
    render(<RunLogSidebar />);
    expect(await screen.findByText(getTranslations('en').runLogs.storageUnavailable)).toBeInTheDocument();
    expect(screen.queryByText(/RuntimeError/)).not.toBeInTheDocument();
  });

  it('loads selected events and passes all log filters to the repository', async () => {
    render(<RunLogSidebar scenarioId="scenario-1" />);
    await selectRun();
    fireEvent.change(screen.getByLabelText('Level'), { target: { value: 'error' } });
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'backend' } });
    fireEvent.change(screen.getByLabelText('Instance'), { target: { value: 'inst-1' } });
    fireEvent.change(screen.getByLabelText('Call-ID'), { target: { value: 'call-1' } });
    fireEvent.change(screen.getByLabelText('Search logs'), { target: { value: 'timeout' } });
    await waitFor(() => expect(mocks.query).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ levels: ['error'], sources: ['backend'], instanceIds: ['inst-1'], sipCallId: 'call-1', text: 'timeout' })));
  });

  it('opens the clicked Call-ID in the SIP tab with its own call filter', async () => {
    render(<RunLogSidebar />);
    await selectRun();
    fireEvent.click(screen.getByRole('button', { name: 'call-1' }));
    expect(screen.getByRole('tab', { name: 'SIP' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('SIP Call-ID')).toHaveValue('call-1');
    await waitFor(() => expect(mocks.query).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ sipCallId: 'call-1' })));
    expect(await screen.findByLabelText('INVITE raw SIP message')).toBeInTheDocument();
  });

  it('retrieves stored raw SIP for a selected timeline message and copies it', async () => {
    render(<RunLogSidebar />);
    await selectRun();
    fireEvent.click(screen.getByRole('tab', { name: 'SIP' }));
    fireEvent.click(await screen.findByLabelText('INVITE raw SIP message'));
    expect(await screen.findByText(/INVITE sip:Bob@example.com/)).toBeInTheDocument();
    expect(mocks.raw).toHaveBeenCalledWith('run-1', 7);
    fireEvent.click(screen.getByRole('button', { name: 'Copy raw SIP message' }));
    await waitFor(() => expect(mocks.copy).toHaveBeenCalledWith('INVITE sip:Bob@example.com SIP/2.0\r\nCall-ID: call-1'));
  });

  it('exports a run and reports its saved path', async () => {
    render(<RunLogSidebar />);
    await selectRun();
    fireEvent.click(screen.getByRole('button', { name: 'Export run' }));
    await waitFor(() => expect(mocks.export).toHaveBeenCalledWith('run-1'));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('/tmp/run-1.zip')));
  });

  it('pins a run and deletes it only after confirmation', async () => {
    render(<RunLogSidebar />);
    await selectRun();
    fireEvent.click(screen.getByRole('button', { name: 'Pin selected run' }));
    await waitFor(() => expect(mocks.pin).toHaveBeenCalledWith('run-1', true));
    mocks.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete run' }));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    expect(mocks.delete).not.toHaveBeenCalled();
    mocks.list.mockResolvedValue({ runs: [], next: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Delete run' }));
    await waitFor(() => expect(mocks.delete).toHaveBeenCalledWith('run-1'));
    expect(await screen.findByText('No saved runs yet.')).toBeInTheDocument();
  });

  it('polls a running run after its last sequence and refreshes metadata on live updates', async () => {
    const running = { ...run, outcome: 'running', finishedAt: 0 };
    mocks.list.mockResolvedValue({ runs: [running], next: 0 });
    mocks.get.mockResolvedValue(running);
    render(<RunLogSidebar />);
    const button = await screen.findByRole('button', { name: /Registration/ });
    vi.useFakeTimers();
    await act(async () => { fireEvent.click(button); });
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: 'Logs' })); });
    mocks.query.mockResolvedValue({ events: [{ ...event, sequence: 8, message: 'New backend line', sipMessage: undefined }], next: 0 });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(mocks.query).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ after: 7 }));
    expect(screen.getByText('New backend line')).toBeInTheDocument();
    vi.useRealTimers();
    const listener = mocks.on.mock.calls.find(([name]) => name === 'log:run-updated')?.[1];
    mocks.get.mockResolvedValue({ ...run, eventCount: 10 });
    await act(async () => { listener({ data: { ...run, eventCount: 10 } }); });
    expect(mocks.get).toHaveBeenCalledWith('run-1');
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it('reads the final persisted lines when a running run finishes between polls', async () => {
    const running = { ...run, outcome: 'running', finishedAt: 0 };
    mocks.list.mockResolvedValue({ runs: [running], next: 0 });
    mocks.get.mockResolvedValue(running);
    render(<RunLogSidebar />);
    await selectRun();
    mocks.get.mockResolvedValue(run);
    mocks.query.mockResolvedValue({ events: [{ ...event, sequence: 8, message: 'Run completed', sipMessage: undefined }], next: 0 });
    const listener = mocks.on.mock.calls.find(([name]) => name === 'log:run-updated')?.[1];
    await act(async () => { listener({ data: run }); });
    expect(await screen.findByText('Run completed')).toBeInTheDocument();
    expect(mocks.query).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ after: 7 }));
  });

  it('pages events with sequence cursors and lets the user return to the earlier page', async () => {
    mocks.query.mockResolvedValueOnce({ events: [event], next: 7 });
    render(<RunLogSidebar />);
    await selectRun();
    mocks.query.mockResolvedValueOnce({ events: [{ ...event, sequence: 9, message: 'Later page' }], next: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Load more events' }));
    expect(await screen.findByText('Later page')).toBeInTheDocument();
    expect(mocks.query).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ after: 7 }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(await screen.findByText('SIP sent INVITE')).toBeInTheDocument();
    expect(mocks.query).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ after: 0 }));
  });

  it('shows repository failures and retries without losing access to the sidebar', async () => {
    mocks.list.mockRejectedValueOnce(new Error('database unavailable'));
    render(<RunLogSidebar />);
    expect(await screen.findByRole('alert')).toHaveTextContent('database unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: /Registration/ })).toBeInTheDocument();
  });
});
