import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import type { Snapshot } from '../capture-api';
import { RunLogWorkspace } from './run-log-workspace';
import { openRunLog, useRunLogStore } from '../store/run-log-store';

const mocks = vi.hoisted(() => ({ resize: undefined as undefined | ((size: { inPixels: number; asPercentage: number }) => void) }));
const capture = vi.hoisted(() => ({ snapshot: vi.fn(), start: vi.fn(), stop: vi.fn() }));
vi.mock('../capture-api', () => ({ captureApi: capture }));
vi.mock('@tanstack/react-router', () => ({ useLocation: () => ({ pathname: '/flow/current-scenario' }), useNavigate: () => vi.fn() }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ messages: getTranslations('en') }) }));
vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({ scenarioId: 'current-scenario', scenarioName: 'Transfer rehearsal' }),
}));
vi.mock('./run-log-sidebar', () => ({ RunLogSidebar: () => <section aria-label="Saved run browser" /> }));
vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children, onResize }: { children: React.ReactNode; onResize?: typeof mocks.resize }) => { if (onResize) mocks.resize = onResize; return <div>{children}</div>; },
  ResizableHandle: () => <div />,
}));
beforeEach(() => {
  useRunLogStore.setState({ request: null, revision: 0 });
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
});

it('gives the canvas the full workspace without duplicating the scenario status', () => {
  render(<RunLogWorkspace><div>Canvas contents</div></RunLogWorkspace>);
  expect(screen.getByText('Canvas contents')).toBeVisible();
  expect(screen.queryByText('Transfer rehearsal')).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Saved run browser' })).not.toBeInTheDocument();
});

it('preserves the inspected run and draft across dock and drawer sizes', async () => {
  let resize!: (width: number) => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      if (target.tagName === 'MAIN') resize = width => this.callback([{ contentRect: { width } } as ResizeObserverEntry], this);
    }
    disconnect() {}
    unobserve() {}
  });
  try {
    render(<RunLogWorkspace><input aria-label="Dial draft" defaultValue="4100" /></RunLogWorkspace>);
    act(() => openRunLog({ runId: 'saved-log' }));
    const browser = screen.getByRole('region', { name: 'Saved run browser' });
    act(() => resize(580));
    const drawer = await screen.findByRole('dialog', { name: 'Run logs' });
    expect(drawer).toContainElement(browser);
    act(() => resize(1180));
    expect(screen.getByRole('complementary', { name: 'Run logs' })).toContainElement(browser);
    act(() => resize(580));
    fireEvent.click(await screen.findByRole('button', { name: 'Close run logs' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByLabelText('Dial draft')).toHaveValue('4100');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('opens a closed sidebar when results request a saved run', () => {
  render(<RunLogWorkspace><div>Canvas contents</div></RunLogWorkspace>);
  act(() => openRunLog({ runId: 'saved-log', sipCallId: 'requested-call' }));
  expect(screen.getByRole('region', { name: 'Saved run browser' })).toBeInTheDocument();
});

it('keeps the canvas mounted and remembers width without reopening a stale log on launch', () => {
  const first = render(<RunLogWorkspace><div>Canvas contents</div></RunLogWorkspace>);
  expect(screen.queryByRole('region', { name: 'Saved run browser' })).not.toBeInTheDocument();
  act(() => openRunLog({ runId: 'log' }));
  expect(screen.getByRole('region', { name: 'Saved run browser' })).toBeInTheDocument();
  expect(screen.getByText('Canvas contents')).toBeInTheDocument();
  act(() => { mocks.resize?.({ inPixels: 520, asPercentage: 40 }); });
  act(() => useRunLogStore.setState({ request: null }));
  fireEvent.click(screen.getByRole('button', { name: 'Close run logs' }));
  first.unmount();
  render(<RunLogWorkspace><div>Canvas contents</div></RunLogWorkspace>);
  expect(JSON.parse(localStorage.getItem('teleflow-run-log-sidebar')!)).toEqual({ width: 520 });
  expect(screen.queryByRole('region', { name: 'Saved run browser' })).not.toBeInTheDocument();
});

describe('Live SIP/RTP capture', () => {
  const idle: Snapshot = { id: '', state: 'idle', error: '', sip: [], rtp: [], packets: 0, dropped: 0 };
  const connecting = { ...idle, id: 'remote-1', state: 'connecting' };
  const invite = { sequence: 1, timestamp: 1700000000100, source: '192.0.2.1:5060', destination: '192.0.2.2:5070', transport: 'UDP', method: 'INVITE', code: 0, callId: 'alpha@pbx', cseq: 41 };
  const media = { streamId: 1, source: '192.0.2.1:12000', destination: '192.0.2.2:12002', ssrc: '0x00face01', payloadType: 8, packets: 4, bytes: 840, lastAt: 1700000001200, lastSequence: 53 };
  const running = { ...connecting, state: 'running', sip: [invite], rtp: [media], packets: 5 };
  const completed = {
    ...running, state: 'completed', packets: 23, dropped: 2,
    sip: [invite,
      { ...invite, sequence: 2, timestamp: 1700000000200, method: 'ACK', callId: 'alpha@pbx2' },
      { ...invite, sequence: 3, timestamp: 1700000000300, source: invite.destination, destination: invite.source, code: 200 },
      { ...invite, sequence: 4, timestamp: 1700000000400, transport: 'TCP', method: 'REGISTER', callId: 'bravo@pbx' }],
    rtp: [
      { ...media, callId: invite.callId, packets: 6, bytes: 1260, lastSequence: 55, lossPercent: 0, jitterMs: 2.75 },
      { ...media, streamId: 2, ssrc: '0x00face02', callId: 'alpha@pbx2' },
      { ...media, streamId: 3, callId: invite.callId, source: media.destination, destination: media.source, packets: 1, bytes: 210, lastSequence: 89, lossPercent: 1.5, jitterMs: 0 },
      { ...media, streamId: 4, ssrc: '0x00face04', callId: '', lossPercent: null, jitterMs: null },
      { ...media, streamId: 5, ssrc: '0x00face05', ambiguous: true },
    ],
  };
  const stopped = { ...running, state: 'stopped' };
  const diagnostic = {
    callId: invite.callId, source: media.source, destination: media.destination,
    code: 0, cseq: 0, elapsedMs: 0, packets: 0, ssrc: '', lost: 0, expected: 0, lossPercent: 0,
  };
  const flagged: Snapshot = {
    ...completed, state: 'running', packets: 150,
    rtp: [
      completed.rtp[0],
      { ...completed.rtp[1], packets: 77, lossPercent: 6.09756 },
      { ...completed.rtp[2], packets: 63 },
    ],
    diagnostics: [
      { ...diagnostic, kind: 'missing-ack', source: invite.source, destination: invite.destination, code: 200, cseq: 41, elapsedMs: 3520 },
      { ...diagnostic, kind: 'one-way-rtp', source: media.destination, destination: media.source, packets: 63, elapsedMs: 2160 },
      { ...diagnostic, kind: 'high-loss', callId: 'alpha@pbx2', ssrc: '0x00face02', lost: 5, expected: 82, lossPercent: 6.09756 },
    ],
  };

  beforeEach(() => {
    vi.useFakeTimers();
    capture.snapshot.mockReset().mockResolvedValue(idle);
    capture.start.mockReset().mockResolvedValue(connecting);
    capture.stop.mockReset().mockResolvedValue(stopped);
  });
  afterEach(() => { vi.useRealTimers(); });

  async function click(name: string) {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
  }

  async function open() {
    const view = render(<RunLogWorkspace><div>Canvas</div></RunLogWorkspace>);
    expect(capture.snapshot).not.toHaveBeenCalled();
    await click('Live SIP/RTP capture');
    return view;
  }

  function fill(label: string, value: string) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }

  function configure() {
    fill('SSH host', 'lab_host');
    fill('SSH port', '2222');
    fill('SSH user', 'capture');
    fill('Interface', 'lo');
    fill('Target IP', '192.0.2.1');
    fill('SIP port', '5070');
    fill('RTP start', '12000');
    fill('RTP end', '12099');
    fill('Duration (s)', '30');
  }

  async function tick(ms = 500) {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  }

  it('requires a valid SSH destination, a single target IP and disjoint, bounded capture filters', async () => {
    await open();
    const start = screen.getByRole('button', { name: 'Start capture' });
    expect(start).toBeDisabled();
    configure();
    for (const [label, invalid, valid] of [
      ['SSH host', '-oProxyCommand=x', 'lab.example.org'],
      ['SSH user', 'name@host', 'observer'],
      ['Interface', '', 'vlan.100'],
      ['Target IP', '192.0.2.0/24', '2001:db8::1'],
      ['SSH port', '65536', '22'],
      ['RTP end', '11999', '12000'],
      ['SIP port', '12000', '5060'],
      ['Duration (s)', '9', '600'],
    ]) {
      fill(label, invalid);
      expect(start).toBeDisabled();
      fill(label, valid);
      expect(start).toBeEnabled();
    }
    await tick(1000);
    expect(capture.snapshot).toHaveBeenCalledTimes(1);
    expect(capture.start).not.toHaveBeenCalled();
  });

  it('associates simultaneous SSH and RTP errors with the fields that need correcting', async () => {
    await open();
    configure();
    fill('SSH host', '-invalid');
    fill('RTP end', '11999');
    expect(screen.getByLabelText('SSH host')).toHaveAccessibleDescription(/SSH host name/);
    expect(screen.getByLabelText('RTP end')).toHaveAccessibleDescription(/RTP start must not exceed RTP end/);
    fill('SSH host', 'lab.example.org');
    expect(screen.getByRole('button', { name: 'Start capture' })).toBeDisabled();
    fill('RTP end', '12099');
    expect(screen.getByRole('button', { name: 'Start capture' })).toBeEnabled();
    expect(capture.start).not.toHaveBeenCalled();
  });

  it('polls one request at a time and discards an in-flight update after Stop', async () => {
    const late = Promise.withResolvers<Snapshot>();
    capture.snapshot.mockResolvedValueOnce(idle).mockResolvedValueOnce(running).mockReturnValueOnce(late.promise);
    await open();
    configure();
    await click('Start capture');
    expect(capture.start).toHaveBeenCalledWith({ host: 'lab_host', port: 2222, user: 'capture', interface: 'lo', address: '192.0.2.1', sipPort: 5070, rtpStart: 12000, rtpEnd: 12099, duration: 30 });
    expect(screen.getByRole('status')).toHaveTextContent(/Connecting/);
    await tick();
    expect(screen.getByText('INVITE')).toBeVisible();
    expect(screen.getByText('840')).toBeVisible();
    await tick(2000);
    expect(capture.snapshot).toHaveBeenCalledTimes(3);
    await click('Stop capture');
    expect(capture.stop).toHaveBeenCalledWith('remote-1');
    await act(async () => { late.resolve(completed); });
    await tick(1000);
    expect(screen.getByRole('status')).toHaveTextContent('Stopped');
    expect(screen.queryByText('REGISTER')).not.toBeInTheDocument();
    expect(capture.snapshot).toHaveBeenCalledTimes(3);
  });

  it('keeps a selected SIP call focused as both RTP directions and their quality measurements arrive', async () => {
    capture.snapshot.mockResolvedValueOnce(running).mockResolvedValueOnce(completed);
    await open();
    await click('alpha@pbx');
    expect(screen.getByText(/No linked RTP streams/)).toBeVisible();
    await tick();
    expect(screen.getByRole('status')).toHaveTextContent('Completed');
    const sip = within(screen.getByRole('table', { name: 'SIP sequence' }));
    expect(sip.getByRole('row', { name: /Source 192\.0\.2\.1:5060.*INVITE.*Destination 192\.0\.2\.2:5070/ })).toBeVisible();
    expect(sip.getByRole('row', { name: /Destination 192\.0\.2\.1:5060.*200 INVITE.*Source 192\.0\.2\.2:5070/ })).toBeVisible();
    expect(sip.queryByText('ACK')).not.toBeInTheDocument();
    expect(sip.queryByText('REGISTER')).not.toBeInTheDocument();
    const rtp = within(screen.getByRole('table', { name: 'RTP streams' }));
    const outgoing = within(rtp.getByRole('row', { name: /Source 192\.0\.2\.1:12000.*Destination 192\.0\.2\.2:12002/ }));
    const incoming = within(rtp.getByRole('row', { name: /Source 192\.0\.2\.2:12002.*Destination 192\.0\.2\.1:12000/ }));
    expect(outgoing.getByText('0%')).toBeVisible();
    expect(outgoing.getByText('2.75 ms')).toBeVisible();
    expect(outgoing.getByText('1260')).toBeVisible();
    expect(incoming.getByText('1.5%')).toBeVisible();
    expect(incoming.getByText('0 ms')).toBeVisible();
    expect(incoming.getByText('210')).toBeVisible();
    expect(rtp.queryByText('840')).not.toBeInTheDocument();
    await tick(1000);
    expect(capture.snapshot).toHaveBeenCalledTimes(2);
  });

  it('searches both panes by substring but selects only the clicked Call-ID in either pane', async () => {
    capture.snapshot.mockResolvedValueOnce(completed);
    await open();
    const sip = within(screen.getByRole('table', { name: 'SIP sequence' }));
    const rtp = within(screen.getByRole('table', { name: 'RTP streams' }));
    fill('Filter by Call-ID', '@pbx2');
    expect(sip.getByText('ACK')).toBeVisible();
    expect(sip.queryByText('INVITE')).not.toBeInTheDocument();
    expect(rtp.getByText('alpha@pbx2')).toBeVisible();
    expect(rtp.queryByText('alpha@pbx')).not.toBeInTheDocument();
    fill('Filter by Call-ID', 'alpha@pbx');
    expect(sip.getByText('ACK')).toBeVisible();
    expect(rtp.getByText('alpha@pbx2')).toBeVisible();
    fireEvent.click(sip.getAllByRole('button', { name: 'alpha@pbx' })[0]);
    expect(sip.queryByText('ACK')).not.toBeInTheDocument();
    expect(rtp.queryByText('alpha@pbx2')).not.toBeInTheDocument();
    fill('Filter by Call-ID', '');
    expect(sip.getByText('REGISTER')).toBeVisible();
    expect(rtp.getByText('alpha@pbx2')).toBeVisible();
    fireEvent.click(rtp.getAllByRole('button', { name: 'alpha@pbx' })[0]);
    expect(screen.getByLabelText('Filter by Call-ID')).toHaveValue('alpha@pbx');
    expect(sip.getByText('INVITE')).toBeVisible();
    expect(sip.queryByText('ACK')).not.toBeInTheDocument();
    expect(rtp.queryByText('alpha@pbx2')).not.toBeInTheDocument();
  });

  it('adds and clears live diagnostics without losing the packet filter or reversing the observed direction', async () => {
    capture.snapshot.mockResolvedValueOnce(running).mockResolvedValueOnce(flagged).mockResolvedValueOnce({ ...flagged, diagnostics: [] });
    await open();
    const search = screen.getByRole('searchbox', { name: 'Filter by Call-ID' });
    search.focus();
    expect(screen.queryByRole('region', { name: 'Call diagnostics' })).not.toBeInTheDocument();
    await tick();
    expect(search).toHaveFocus();
    const panel = screen.getByRole('region', { name: 'Call diagnostics' });
    const ack = within(panel).getByRole('listitem', { name: 'Missing ACK' });
    expect(ack).toHaveTextContent(/200.*CSeq 41.*3520 ms/);
    expect(ack).toHaveTextContent('Expected ACK: 192.0.2.1:5060 → 192.0.2.2:5070');
    expect(ack).toHaveTextContent(/ACK route.*Contact/);
    const oneWay = within(panel).getByRole('listitem', { name: 'One-way RTP' });
    expect(oneWay).toHaveTextContent(/63 packets.*2160 ms/);
    expect(oneWay).toHaveTextContent('Observed RTP: 192.0.2.2:12002 → 192.0.2.1:12000');
    expect(oneWay).toHaveTextContent(/NAT.*firewall.*hold.*VAD.*one-sided capture/);
    const loss = within(panel).getByRole('listitem', { name: 'High RTP loss' });
    expect(loss).toHaveTextContent(/SSRC 0x00face02.*5 of 82.*6\.1%/);
    expect(loss).toHaveTextContent('Observed RTP: 192.0.2.1:12000 → 192.0.2.2:12002');
    expect(loss).toHaveTextContent(/network loss.*capture drops/);
    await tick();
    expect(panel).not.toBeInTheDocument();
    expect(search).toHaveFocus();
  });

  it('filters new diagnostics by the selected call and focuses both packet panes from a diagnostic Call-ID', async () => {
    capture.snapshot.mockResolvedValueOnce(running).mockResolvedValueOnce(flagged);
    await open();
    await click('alpha@pbx');
    await tick();
    const issues = within(screen.getByRole('region', { name: 'Call diagnostics' }));
    expect(issues.getByText('Missing ACK')).toBeVisible();
    expect(issues.getByText('One-way RTP')).toBeVisible();
    expect(issues.queryByText('High RTP loss')).not.toBeInTheDocument();
    fill('Filter by Call-ID', ' @pbx2 ');
    expect(issues.getByText('High RTP loss')).toBeVisible();
    expect(issues.queryByText('Missing ACK')).not.toBeInTheDocument();
    await click('Clear filter');
    expect(issues.getByText('High RTP loss')).toBeVisible();
    fireEvent.click(issues.getAllByRole('button', { name: 'alpha@pbx' })[0]);
    expect(screen.getByLabelText('Filter by Call-ID')).toHaveValue('alpha@pbx');
    expect(screen.queryByText('High RTP loss')).not.toBeInTheDocument();
    for (const name of ['SIP sequence', 'RTP streams']) {
      const table = within(screen.getByRole('table', { name }));
      expect(table.getAllByText('alpha@pbx')[0]).toBeVisible();
      expect(table.queryByText('alpha@pbx2')).not.toBeInTheDocument();
    }
    fill('Filter by Call-ID', 'bravo');
    expect(screen.queryByRole('region', { name: 'Call diagnostics' })).not.toBeInTheDocument();
    await click('Clear filter');
    expect(screen.getByText('High RTP loss')).toBeVisible();
  });

  it('lets keyboard users scroll or collapse the findings while keeping SIP and RTP controls available', async () => {
    capture.snapshot.mockResolvedValueOnce(flagged);
    await open();
    const issues = within(screen.getByRole('region', { name: 'Call diagnostics' }));
    const list = issues.getByRole('list');
    list.focus();
    expect(list).toHaveFocus();
    const toggle = issues.getByRole('button', { name: /Call diagnostics/ });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(list).not.toBeVisible();
    const rtp = within(screen.getByRole('table', { name: 'RTP streams' }));
    fireEvent.click(rtp.getByRole('button', { name: 'alpha@pbx2' }));
    expect(within(screen.getByRole('table', { name: 'SIP sequence' })).getByText('ACK')).toBeVisible();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(issues.getByText('High RTP loss')).toBeVisible();
    expect(issues.queryByText('One-way RTP')).not.toBeInTheDocument();
  });

  it('restores unlinked and ambiguous streams with unknown quality when the Call-ID filter is cleared', async () => {
    capture.snapshot.mockResolvedValueOnce(completed);
    await open();
    await click('bravo@pbx');
    expect(screen.getByText(/No linked RTP streams/)).toBeVisible();
    expect(screen.queryByRole('table', { name: 'RTP streams' })).not.toBeInTheDocument();
    await click('Clear filter');
    expect(screen.getByRole('searchbox', { name: 'Filter by Call-ID' })).toHaveFocus();
    const rtp = within(screen.getByRole('table', { name: 'RTP streams' }));
    const unlinked = within(rtp.getByRole('row', { name: /0x00face04/ }));
    const ambiguous = within(rtp.getByRole('row', { name: /0x00face05/ }));
    expect(unlinked.getByText('Unlinked')).toBeVisible();
    expect(ambiguous.getByText('Ambiguous')).toBeVisible();
    expect(unlinked.getAllByText('—')).toHaveLength(2);
    expect(ambiguous.getAllByText('—')).toHaveLength(2);
    expect(rtp.getByText('alpha@pbx2')).toBeVisible();
    expect(screen.getByText('INVITE')).toBeVisible();
  });

  it('clears the selected call when the capture ID changes', async () => {
    capture.snapshot.mockResolvedValueOnce({ ...completed, state: 'running' }).mockResolvedValueOnce({ ...stopped, id: 'remote-2' });
    await open();
    await click('bravo@pbx');
    await tick();
    expect(screen.getByLabelText('Filter by Call-ID')).toHaveValue('');
    expect(screen.getByText('INVITE')).toBeVisible();
    expect(screen.getByText('Unlinked')).toBeVisible();
  });

  it('stops an active capture restored on open when the workspace unmounts', async () => {
    capture.snapshot.mockResolvedValue(running);
    const view = await open();
    expect(screen.getByText('INVITE')).toBeVisible();
    view.unmount();
    await tick(1000);
    expect(capture.stop).toHaveBeenCalledExactlyOnceWith('remote-1');
    expect(capture.snapshot).toHaveBeenCalledTimes(1);
  });

  it('stops a late Start before restoring the next open dialog', async () => {
    const late = Promise.withResolvers<Snapshot>();
    capture.start.mockReturnValueOnce(late.promise);
    capture.snapshot.mockResolvedValueOnce(idle).mockResolvedValueOnce(stopped);
    await open();
    configure();
    await click('Start capture');
    await click('Close');
    await click('Live SIP/RTP capture');
    await act(async () => { late.resolve(connecting); });
    expect(capture.stop).toHaveBeenCalledExactlyOnceWith('remote-1');
    expect(screen.getByRole('status')).toHaveTextContent('Stopped');
    expect(screen.getByLabelText('SSH user')).toHaveValue('');
  });

  it('keeps the stop control available if snapshot refresh fails', async () => {
    capture.snapshot.mockResolvedValueOnce(running).mockRejectedValueOnce(new Error('Capture service unavailable'));
    await open();
    await tick();
    expect(screen.getByRole('alert')).toHaveTextContent('Capture service unavailable');
    await click('Stop capture');
    expect(screen.getByRole('status')).toHaveTextContent('Stopped');
  });
});
