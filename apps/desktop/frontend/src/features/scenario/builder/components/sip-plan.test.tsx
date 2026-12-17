import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { logApi, type LogEvent, type Run } from '@/features/logs/api';
import { I18nProvider } from '@/lib/i18n/provider';
import { SipPlan } from './sip-plan';

const nodes = [
  { id: 'a', type: 'phone', data: { dn: '301', pbxHost: 'example.org', authPassword: 'hidden-password' } },
  { id: 'b', type: 'command', data: { command: 'MakeCall', number: '402' } },
  { id: 'c', type: 'event', data: { event: 'Connected' } },
].map((node) => ({ ...node, position: { x: 0, y: 0 } }));
const edges = [
  { id: 'one', source: 'a', target: 'b' },
  { id: 'two', source: 'b', target: 'c' },
];
const run: Run = {
  id: 'last',
  scenarioId: 'scenario',
  scenarioName: 'private',
  startedAt: 5010,
  finishedAt: 5100,
  outcome: 'failed',
  kind: 'test',
  pinned: false,
  eventCount: 5,
  dropped: 1,
  error: 'hidden-error',
};
const invite: LogEvent = {
  instanceId: 'a',
  source: 'sip',
  kind: 'sip',
  nodeId: '',
  level: 'info',
  sequence: 4,
  timestamp: 5050,
  message: 'hidden-message',
  sipMessage: {
    direction: 'sent',
    method: 'INVITE',
    callId: 'hidden-id',
    cseq: 1,
    messageType: 'request',
    routeKind: 'pbx',
    from: '301',
    to: '402',
    raw: 'hidden-raw',
    hasRaw: true,
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

it('pairs an expected response with real SIP evidence from the last finished run, even on failure', async () => {
  vi.spyOn(logApi, 'listRuns').mockResolvedValue({
    runs: [
      { ...run, id: 'other', scenarioId: 'different', startedAt: 9000 },
      { ...run, id: 'live', outcome: 'running', finishedAt: undefined, startedAt: 7000 },
      run,
      { ...run, id: 'older', startedAt: 4000, outcome: 'completed' },
    ],
  });
  vi.spyOn(logApi, 'queryEvents').mockImplementation(async (id, filter) => ({
    events:
      id === 'last' && filter.sipOnly
        ? [
            invite,
            {
              ...invite,
              sequence: 5,
              sipMessage: { ...invite.sipMessage, direction: 'received', messageType: 'response', responseCode: 486 },
            },
          ]
        : [],
  }));
  const raw = vi.spyOn(logApi, 'getRawMessage');
  const close = vi.fn();
  render(<SipPlan nodes={nodes} edges={edges} scenarioId="scenario" onClose={close} />, { wrapper: I18nProvider });
  const dialog = screen.getByRole('dialog', { name: /SIP/ });
  const row = await within(dialog).findByRole('row', { name: /PBX → 301.*200.*INVITE.*486/ });
  expect(within(row).getByRole('cell')).toHaveTextContent('#5');
  expect(dialog).toHaveTextContent(/incomplete/i);
  expect(dialog).not.toHaveTextContent(/hidden-|private/);
  expect(raw).not.toHaveBeenCalled();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
});

it('preserves the preview when history is unavailable without showing backend text', async () => {
  vi.spyOn(logApi, 'listRuns').mockRejectedValueOnce(new Error('hidden-error')).mockResolvedValue({ runs: [] });
  render(<SipPlan nodes={nodes} edges={edges} scenarioId="scenario" onClose={() => {}} />, { wrapper: I18nProvider });
  expect(await screen.findByRole('alert')).not.toHaveTextContent('hidden-error');
  expect(screen.getByRole('row', { name: /301 → PBX.*INVITE/ })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /retry/i }));
  expect(await screen.findByText(/no saved run/i)).toBeVisible();
});

it('does not fall back to another scenario for an unsaved graph', () => {
  const list = vi.spyOn(logApi, 'listRuns');
  render(<SipPlan nodes={nodes} edges={edges} scenarioId="" onClose={() => {}} />, { wrapper: I18nProvider });
  expect(screen.queryByRole('row', { name: /301 → PBX.*REGISTER/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Registration/ }));
  expect(screen.getByRole('row', { name: /301 → PBX.*REGISTER/ })).toBeVisible();
  expect(list).not.toHaveBeenCalled();
});

it('renders one three-party heading, with a separate arrow for each observed leg', () => {
  const both = [
    ...nodes,
    { id: 'receiver', type: 'phone', data: { dn: '402', pbxHost: 'example.org' }, position: { x: 0, y: 220 } },
    { id: 'receive', type: 'event', data: { event: 'Incoming', matchMode: 'any_caller' }, position: { x: 260, y: 220 } },
  ];
  render(
    <SipPlan
      nodes={both}
      edges={[...edges, { id: 'in', source: 'receiver', target: 'receive' }]}
      scenarioId=""
      onClose={() => {}}
    />,
    { wrapper: I18nProvider },
  );
  expect(screen.getByRole('rowheader', { name: /301 → PBX → 402/ })).toBeVisible();
  expect(screen.getByRole('row', { name: /301 → PBX · TX.*INVITE/ })).toBeVisible();
  expect(screen.getByRole('row', { name: /PBX → 402 · RX.*INVITE/ })).toBeVisible();
  expect(screen.queryByText('Number only')).toBeNull();
});
