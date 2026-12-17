import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { nextTraffic, trafficKey } from '@/features/execution/lib/rtp-traffic';
import { DeskRun } from './live-desk-model';
import { groupIncidents, IncidentList } from './incidents';

function busy(run: DeskRun, id: string, seq: number, peer: string) {
  const base = { instanceId: 'caller', runId: 'current', nodeId: '', timestamp: 1000, instanceLabel: '1000' };
  run.log({
    ...base,
    sequence: seq,
    level: 'info',
    source: 'sip',
    message: 'Busy Here',
    sipMessage: {
      pool: true,
      direction: 'received',
      method: 'INVITE',
      messageType: 'response',
      callId: id,
      from: '1003',
      to: peer,
      responseCode: 486,
      reasonPhrase: 'Busy Here',
      timestampMicros: 1000670,
    },
  });
  for (const n of [1, 2])
    run.log({
      ...base,
      sequence: seq + n,
      source: 'action',
      level: 'error',
      nodeId: n === 1 ? 'dial' : 'connected',
      message: n === 1 ? 'setup failed' : 'connection failed',
      callId: `caller-call-${seq}`,
      sipCallId: id,
    });
}
it('shows one row per call, not one per log, even for simultaneous failures on one DN', () => {
  const run = new DeskRun('current', []);
  busy(run, 'one', 1, '1103');
  busy(run, 'two', 4, '1111');
  const items = groupIncidents(run.snapshot().issues, {});
  expect(items[0].logs.map((log) => log.source)).toEqual(['sip', 'action', 'action']);
  expect(items.map((i) => [i.callId, i.logs.length])).toEqual([
    ['two', 3],
    ['one', 3],
  ]);
  const trace = vi.fn();
  render(
    <I18nProvider>
      <IncidentList items={items} onTrace={trace} />
    </I18nProvider>,
  );
  expect(screen.queryByText('setup failed')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '1103' } });
  expect(screen.queryByText(/1111/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Details.*3/ }));
  expect(screen.getByText('setup failed')).toBeVisible();
  expect(screen.getByText('connection failed')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'SIP · one' }));
  expect(trace).toHaveBeenCalledWith('one', false, { instanceId: 'caller' });
});
it('keeps registration and uncorrelated errors separate while joining RTP to its own failed call', () => {
  const run = new DeskRun('current', []);
  busy(run, 'one', 1, '1103');
  const base = {
    instanceId: 'caller',
    runId: 'current',
    nodeId: '',
    timestamp: 1001,
    message: 'error',
    level: 'error' as const,
  };
  run.log({
    ...base,
    source: 'sip',
    sipMessage: { method: 'REGISTER', direction: 'received', responseCode: 403, callId: 'one', to: '1003' },
  });
  run.log(base);
  run.log(base);
  const track = nextTraffic(undefined, {
    instanceId: 'caller',
    sipCallId: 'one',
    rxEnabled: true,
    rxActive: true,
    sent: 20,
    received: 0,
    timestamp: 1001,
    final: true,
  });
  const items = groupIncidents(run.snapshot().issues, { [trafficKey('caller', 'one')]: track });
  expect(items).toHaveLength(4);
  expect(items.find((i) => i.track)?.logs).toHaveLength(3);
  expect(items.filter((i) => i.kind === 'registration')).toHaveLength(1);
});

it('offers the captured leg even when its RTP is healthy, not a recording from a different pool', () => {
  const run = new DeskRun('current', []);
  busy(run, 'shared', 1, '1103');
  busy(run, 'unrecorded', 4, '1105');
  const clip = (instanceId: string, sipCallId: string) => nextTraffic(undefined, {
    instanceId, sipCallId, timestamp: 1001, rxEnabled: true, rxActive: true, sent: 20, received: 20, final: true,
    recording: 'ready', recordingStartedAt: 300, recordingUrl: `/audio/${instanceId}`,
  });
  const items = groupIncidents(run.snapshot().issues, {
    [trafficKey('caller', 'shared')]: clip('caller', 'shared'),
    [trafficKey('receiver', 'shared')]: clip('receiver', 'shared'),
    [trafficKey('receiver', 'unrecorded')]: clip('receiver', 'unrecorded'),
  });
  const trace = vi.fn();
  render(
    <I18nProvider>
      <IncidentList items={items} onTrace={trace} />
    </I18nProvider>,
  );
  expect(screen.queryByText(/stalled|No inbound/)).toBeNull();
  expect(screen.queryByRole('button', { name: /recording.*unrecorded/i })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'RTP · shared' }));
  expect(trace).toHaveBeenCalledWith('shared', true, { instanceId: 'caller' });
  fireEvent.click(screen.getByRole('button', { name: /recording.*shared/i }));
  expect(screen.getByRole('dialog').querySelector('audio')).toHaveAttribute('src', '/audio/caller');
});

it('distinguishes the two failing legs of a shared Call-ID by their configured groups', () => {
  const run = new DeskRun('current', []);
  for (const instanceId of ['out', 'in']) {
    run.log({
      instanceId, runId: 'current', nodeId: '', timestamp: 1001, message: 'Busy', level: 'info', source: 'sip',
      sipMessage: {
        method: 'INVITE', direction: instanceId === 'out' ? 'received' : 'sent',
        from: '101', to: '902', responseCode: 486, callId: 'shared',
      },
    });
  }
  const trace = vi.fn();
  render(
    <I18nProvider>
      <IncidentList items={groupIncidents(run.snapshot().issues, {})} onTrace={trace} groups={[
        { id: 'out', role: 'uac', startDn: '101', endDn: '102', label: 'Outbound' },
        { id: 'in', role: 'uas', startDn: '901', endDn: '909', label: 'Queue' },
      ]} />
    </I18nProvider>,
  );
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Queue' } });
  expect(screen.queryByRole('article', { name: /UAC/ })).toBeNull();
  const receiver = screen.getByRole('article', { name: /UAS.*Queue/ });
  fireEvent.click(within(receiver).getByRole('button', { name: 'SIP · shared' }));
  expect(trace).toHaveBeenCalledWith('shared', false, { instanceId: 'in' });
});
