import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { chooseOption } from '@/test/choose-option';
import { RunLogSidebar } from './run-log-sidebar';
import { openRunLog, refreshRunLogs, useRunLogStore } from '../store/run-log-store';

const mocks = vi.hoisted(() => ({
  list: vi.fn(), get: vi.fn(), query: vi.fn(), calls: vi.fn(), find: vi.fn(), raw: vi.fn(), export: vi.fn(), pin: vi.fn(), delete: vi.fn(),
  confirm: vi.fn(), toast: vi.fn(), on: vi.fn(), off: vi.fn(), copy: vi.fn(), callRTP: vi.fn(),
  deleteRecording: vi.fn(), incident: vi.fn(), desktop: vi.fn(),
}));
vi.mock('../api', () => ({ logApi: { listRuns: mocks.list, getRun: mocks.get, listCalls: mocks.calls, findRunByTestRun: mocks.find, queryEvents: mocks.query, getCallRTP: mocks.callRTP, getRawMessage: mocks.raw, exportRun: mocks.export, exportIncident: mocks.incident, setPinned: mocks.pin, deleteRun: mocks.delete, deleteRecording: mocks.deleteRecording } }));
vi.mock('@/features/execution/components/recording-player', () => ({
  RecordingPlayer: ({ label, url, seek }: { label: string; url: string; seek?: { seconds: number } }) =>
    <output aria-label={label}>{url} {seek?.seconds}</output>,
}));
vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...await importOriginal<typeof import('@wailsio/runtime')>(),
  Events: { On: mocks.on }, System: { IsDesktop: mocks.desktop },
}));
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
  mocks.incident.mockResolvedValue('/tmp/incident.zip');
  mocks.desktop.mockReturnValue(false);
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
  it('exports only explicitly attached evidence and forgets the selection after cancelling the picker', async () => {
    mocks.desktop.mockReturnValue(true);
    mocks.incident.mockResolvedValueOnce('');
    mocks.get.mockResolvedValue({ ...run, recordings: [
      { id: 'one', instanceId: 'a', sipCallId: 'first-leg', startedAt: 1500, url: '/call-audio/first.wav' },
      { id: 'two', instanceId: 'b', sipCallId: 'second-leg', startedAt: 2000, url: '/call-audio/second.wav' },
    ] });
    render(<RunLogSidebar />);
    await selectRun();
    fireEvent.click(screen.getByRole('button', { name: 'Choose incident attachments' }));
    const leg = screen.getByRole('checkbox', { name: /second-leg/ });
    const pcap = screen.getByRole('checkbox', { name: /PCAP/ });
    expect(leg).not.toBeChecked();
    expect(pcap).not.toBeChecked();
    expect(screen.getByRole('dialog')).toHaveTextContent(/unmasked/i);
    fireEvent.click(leg);
    fireEvent.click(pcap);
    fireEvent.click(screen.getByRole('button', { name: 'Save ZIP' }));
    await waitFor(() => expect(mocks.incident).toHaveBeenCalledWith(run.id, ['two'], true, 'en'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.toast).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Incident ZIP' }));
    await waitFor(() => expect(mocks.incident).toHaveBeenLastCalledWith(run.id, [], false, 'en'));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('/tmp/incident.zip')));
    expect(mocks.export).not.toHaveBeenCalled();
  });

  it('lets a browser user copy the run ID to locate the evidence in the desktop app', async () => {
    render(<RunLogSidebar />);
    await selectRun();
    fireEvent.click(screen.getByRole('button', { name: 'Incident ZIP' }));
    expect(screen.getByRole('dialog')).toHaveTextContent(/desktop app/i);
    fireEvent.click(screen.getByRole('button', { name: 'Copy run ID' }));
    await waitFor(() => expect(mocks.copy).toHaveBeenCalledWith(run.id));
    expect(mocks.incident).not.toHaveBeenCalled();
  });

  it('reopens recordings from test history, follows SIP timestamps and deletes only the selected leg', async () => {
    const recording = { id: 'caller', instanceId: 'inst-1', instanceLabel: '4000', sipCallId: 'call-1', startedAt: 1100, url: '/call-audio/a.wav' };
    mocks.get.mockResolvedValue({ ...run, recordings: [
      { ...recording, id: 'other', instanceId: 'inst-2', instanceLabel: '5000', sipCallId: 'call-2', url: '/call-audio/b.wav' },
      recording,
    ] });
    render(<RunLogSidebar />);
    act(() => openRunLog({ testRunId: 42 }));
    expect(await screen.findByLabelText('5000')).toHaveTextContent('/call-audio/b.wav');
    await chooseOption(screen.getByRole('combobox', { name: 'Call recordings' }), /4000.*call-1/);
    expect(screen.getByLabelText('4000')).toHaveTextContent('/call-audio/a.wav');
    fireEvent.click(screen.getByRole('tab', { name: 'SIP' }));
    fireEvent.click(await screen.findByLabelText('INVITE raw SIP message'));
    expect(screen.getByLabelText('4000')).toHaveTextContent('/call-audio/a.wav 0.4');
    expect(screen.queryByLabelText('5000')).toBeNull();
    mocks.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete recording' }));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    expect(mocks.deleteRecording).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete recording' }));
    await waitFor(() => expect(mocks.deleteRecording).toHaveBeenCalledWith(run.id, 'caller'));
    await waitFor(() => expect(screen.queryByLabelText('4000')).toBeNull());
    expect(screen.getByLabelText('INVITE raw SIP message')).toBeVisible();
    expect(mocks.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Calls' }));
    expect(screen.getByLabelText('5000')).toHaveTextContent('/call-audio/b.wav');
  });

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

  it('keeps the failed assertion and its SIP evidence visible even when no error was logged', async () => {
    const failed = { ...run, outcome: 'failed', testRunId: 77 };
    mocks.find.mockResolvedValue(failed);
    mocks.get.mockResolvedValue({
      ...failed,
      failure: {
        execution: 'completed', passed: false, checks: [], gates: [],
        callChecks: [{ rule: 'CALL TX INVITE -> RX INVITE=486', passed: false, calls: 1, passedCalls: 0,
          failures: [{ step: 'RX INVITE=486', observed: 'RX INVITE=200', callId: 'unexpected-answer' }] }],
      },
    });
    mocks.query.mockResolvedValue({ events: [] });
    render(<RunLogSidebar />);
    act(() => openRunLog({ testRunId: 77 }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Logs' }));
    expect(await screen.findByText('RX INVITE=486')).toBeVisible();
    expect(screen.getByText('RX INVITE=200')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: getTranslations('en').scenarioTest.sipTrace }));
    expect(screen.getByLabelText('SIP Call-ID')).toHaveValue('unexpected-answer');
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
    await chooseOption(screen.getByRole('combobox', { name: 'Call result' }), 'Failed');
    fireEvent.change(screen.getByLabelText('Search Call-ID or number'), { target: { value: '100' } });
    await waitFor(() => expect(mocks.calls).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ result: 'failed', query: '100' })));
    mocks.calls.mockResolvedValueOnce({ calls: [{ sipCallId: 'next-call', result: 'passed', messages: 3, problems: 0 }], next: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Load more calls' }));
    expect(await screen.findByText('next-call')).toBeInTheDocument();
    expect(mocks.calls).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ after: 'cursor-1' }));
    expect(screen.getByText('Busy Here')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'failed-call' }));
    expect(screen.getByRole('tab', { name: 'SIP' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('SIP Call-ID')).toHaveValue('failed-call');
    fireEvent.click(screen.getByRole('tab', { name: 'Calls' }));
    expect(screen.getByRole('combobox', { name: 'Call result' })).toHaveTextContent('Failed');
    expect(screen.getByLabelText('Search Call-ID or number')).toHaveValue('100');
  });

  it('opens the failed response rather than the challenge, the ACK or a REGISTER with the same Call-ID', async () => {
    mocks.calls.mockResolvedValue({ calls: [{ sipCallId: 'call-1', result: 'failed', finalCode: 486, reason: 'Busy Here', messages: 4, problems: 1 }] });
    const reply = { ...event.sipMessage, direction: 'received', messageType: 'response', responseCode: 486, reasonPhrase: 'Busy Here' };
    mocks.query.mockResolvedValue({ events: [
      event,
      { ...event, sequence: 8, sipMessage: { ...reply, responseCode: 407, reasonPhrase: 'Proxy Authentication Required' } },
      { ...event, sequence: 9, sipMessage: reply },
      { ...event, sequence: 10, sipMessage: { ...event.sipMessage, method: 'ACK' } },
      { ...event, sequence: 11, sipMessage: { ...reply, method: 'REGISTER' } },
    ] });
    mocks.raw.mockImplementation(async (_run, seq) => seq === 9 ? 'SIP/2.0 486 Busy Here\r\nCSeq: 2 INVITE' : 'Other transaction');
    render(<RunLogSidebar />);
    fireEvent.click(await screen.findByRole('button', { name: /Registration/ }));
    fireEvent.click(await screen.findByRole('button', { name: /View raw SIP message.*486/ }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('CSeq: 2 INVITE'));
    expect(screen.getByRole('button', { name: /486 Busy Here.*raw SIP message/ })).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.raw.mock.calls).toEqual([['run-1', 9]]);
  });

  it('plays only an available recording for the requested call and does not replay it on tab return', async () => {
    mocks.calls.mockResolvedValue({ calls: [
      { sipCallId: 'call-1', result: 'passed', messages: 5, problems: 0 },
      { sipCallId: 'call-2', result: 'passed', messages: 5, problems: 0 },
    ] });
    mocks.get.mockResolvedValue({ ...run, recordings: [
      { id: 'other', instanceId: 'c', sipCallId: 'other-call', startedAt: 1100, url: '/other.wav' },
      { id: 'missing', instanceId: 'b', sipCallId: 'call-2', startedAt: 1200 },
      { id: 'wanted', instanceId: 'a', sipCallId: 'call-1', startedAt: 1300, url: '/wanted.wav' },
    ] });
    render(<RunLogSidebar />);
    fireEvent.click(await screen.findByRole('button', { name: /Registration/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Play call recording.*call-1/ }));
    expect(screen.queryByRole('button', { name: /Play call recording.*call-2/ })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Call recordings' })).toHaveTextContent(/a · .* · call-1/);
    expect(screen.getByLabelText('a')).toHaveTextContent('/wanted.wav 0');
    fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Calls' }));
    expect(screen.getByLabelText('a')).toHaveTextContent(/^\/wanted\.wav$/);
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
    await chooseOption(screen.getByRole('combobox', { name: 'Run outcome' }), 'Failed');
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

  it('queries pinned failures without losing the scenario filter', async () => {
    render(<RunLogSidebar scenarioId="scenario-1" />);
    fireEvent.click(screen.getByLabelText('Current scenario only'));
    fireEvent.click(screen.getByRole('button', { name: 'Failed runs only' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pinned runs only' }));
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith({ outcome: 'failed', pinnedOnly: true, scenarioId: 'scenario-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pinned runs only' }));
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith({ outcome: 'failed', scenarioId: 'scenario-1' }));
  });

  it('inspects warnings and errors together, then clears all filters without leaving the run', async () => {
    render(<RunLogSidebar />);
    await selectRun();
    fireEvent.click(screen.getByRole('button', { name: 'Warnings and errors' }));
    fireEvent.change(screen.getByLabelText('Search logs'), { target: { value: 'timeout' } });
    await waitFor(() => expect(mocks.query).toHaveBeenLastCalledWith('run-1', expect.objectContaining({
      levels: expect.arrayContaining(['warning', 'error']), text: 'timeout',
    })));
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(mocks.query).toHaveBeenLastCalledWith('run-1', { after: 0, limit: 500 }));
    expect(screen.getByLabelText('Search logs')).toHaveValue('');
  });

  it('loads selected events and passes all log filters to the repository', async () => {
    render(<RunLogSidebar scenarioId="scenario-1" />);
    await selectRun();
    fireEvent.click(screen.getByRole('button', { name: 'More filters' }));
    await chooseOption(screen.getByRole('combobox', { name: 'Level' }), 'ERROR');
    await chooseOption(screen.getByRole('combobox', { name: 'Source' }), 'BACKEND');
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
    await waitFor(() => expect(mocks.query).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ sipCallId: 'call-1', sipOnly: true })));
    expect(await screen.findByLabelText('INVITE raw SIP message')).toBeInTheDocument();
  });

  it('separates REGISTER messages from call signaling in the inspector tabs', async () => {
    render(<RunLogSidebar />);
    await selectRun();
    fireEvent.click(screen.getByRole('tab', { name: 'REGISTER' }));
    await waitFor(() => expect(mocks.query).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ sipOnly: true, sipMethods: ['REGISTER'] })));
    fireEvent.click(screen.getByRole('tab', { name: 'SIP' }));
    await waitFor(() => expect(mocks.query).toHaveBeenLastCalledWith('run-1', expect.objectContaining({ sipOnly: true, excludeSipMethods: ['REGISTER'] })));
    expect(mocks.query).not.toHaveBeenLastCalledWith('run-1', expect.objectContaining({ sipMethods: ['REGISTER'] }));
  });

  it('opens stored RTP for the selected wire call and jumps to the SIP signal before a measurement', async () => {
    mocks.calls.mockResolvedValue({ calls: [{ sipCallId: 'call-1', result: 'passed', messages: 3, problems: 0 }] });
    mocks.query.mockResolvedValue({ events: [event,
      { ...event, sequence: 8, timestamp: 1700, sipMessage: { ...event.sipMessage, method: 'ACK' } },
      { ...event, sequence: 9, timestamp: 2100, sipMessage: { ...event.sipMessage, method: 'BYE' } },
    ] });
    mocks.callRTP.mockResolvedValue([{ instanceId: 'inst-1', at: 2050, startedAt: 1750, received: 98, lost: 2, lossPercent: 2, jitterMs: 12.5, mos: 4.1, final: true }]);
    mocks.raw.mockResolvedValue('ACK sip:Bob@example.com SIP/2.0\r\nCall-ID: call-1');
    render(<RunLogSidebar />);
    fireEvent.click(await screen.findByRole('button', { name: /Registration/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'RTP quality: call-1' }));
    expect(await screen.findByRole('img', { name: 'RTP jitter (ms)' })).toBeVisible();
    expect(mocks.callRTP).toHaveBeenCalledWith('run-1', 'call-1');
    expect(screen.getByText('12.50')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Previous SIP signal: ACK/ }));
    expect(await screen.findByRole('button', { name: 'ACK raw SIP message' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('ACK sip:Bob@example.com SIP/2.0'));
    expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toBeVisible();
    expect(mocks.raw).toHaveBeenCalledWith('run-1', 8);
  });

  it('shows the saved selected codec without a third SIP signal or a request for raw bytes', async () => {
    mocks.query.mockResolvedValue({ events: [
      { ...event, sipMessage: { ...event.sipMessage, cseq: 1, audioCodecs: 'PCMA,PCMU', hasRaw: false } },
      { ...event, sequence: 8, sipMessage: { ...event.sipMessage, cseq: 1, messageType: 'response', responseCode: 200, direction: 'received', audioCodecs: 'PCMU', hasRaw: false } },
      { ...event, sequence: 9, source: 'action', kind: 'audio-codec', sipMessage: undefined,
        negotiatedAudio: { callId: 'call-1', codec: 'PCMU', cseq: 1, txPayload: 0, rxPayload: 0, clockRate: 8000 } },
    ] })
    render(<RunLogSidebar />)
    act(() => openRunLog({ runId: run.id, sipCallId: 'call-1' }))
    expect(await screen.findByRole('region', { name: 'Connected audio codec' })).toHaveTextContent('PCMU/8000 · PT 0')
    expect(screen.getByTestId('timeline-detail').querySelectorAll('g[role=button]')).toHaveLength(2)
    expect(mocks.raw).not.toHaveBeenCalled()
  })

  it('retrieves stored raw SIP for a selected timeline message and copies it', async () => {
    render(<RunLogSidebar />);
    await selectRun();
    fireEvent.click(screen.getByRole('tab', { name: 'SIP' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open SIP ladder' }));
    expect(screen.getByRole('dialog', { name: 'SIP ladder' })).toHaveTextContent('call-1');
    expect(mocks.raw).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByLabelText('INVITE raw SIP message'));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('INVITE sip:Bob@example.com SIP/2.0'));
    expect(mocks.raw).toHaveBeenCalledWith('run-1', 7);
    fireEvent.click(screen.getByRole('button', { name: 'Copy raw SIP message' }));
    await waitFor(() => expect(mocks.copy).toHaveBeenCalledWith('INVITE sip:Bob@example.com SIP/2.0\r\nCall-ID: call-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Close SIP ladder' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open SIP ladder' })).toHaveFocus());
  });

  it('clears the previous raw message without fetching a body when only metadata was saved', async () => {
    mocks.query.mockResolvedValue({ events: [event, {
      ...event, sequence: 8, timestamp: 1700, message: 'SIP sent ACK',
      sipMessage: { ...event.sipMessage, method: 'ACK', hasRaw: undefined },
    }], next: 0 });
    render(<RunLogSidebar />);
    act(() => openRunLog({ runId: run.id, sipCallId: 'call-1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'INVITE raw SIP message' }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('INVITE sip:Bob@example.com'));
    fireEvent.click(screen.getByRole('button', { name: 'ACK raw SIP message' }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Raw SIP Message' })).toHaveTextContent('Raw SIP unavailable'));
    expect(screen.getByRole('region', { name: 'Raw SIP Message' })).not.toHaveTextContent('INVITE sip:Bob@example.com');
    expect(mocks.raw).not.toHaveBeenCalledWith('run-1', 8);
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
