import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { nextTraffic, trafficKey } from '@/features/execution/lib/rtp-traffic';
import { DeskRun, type DeskLine } from './live-desk-model';
import { DnHeatmap, classify } from './dn-heatmap';

const line: DeskLine = {
  key: 'a',
  instanceId: 'caller',
  dn: '0042',
  confirmed: true,
  registration: {
    status: 'registered',
    instanceId: 'caller',
    dn: '0042',
    label: '0042',
    registrar: false,
    endpoint: 'localhost',
    at: 1,
    callId: 'registration',
    expiresAt: 9000,
  },
  call: { instanceId: 'caller', callId: 'dialog', at: 20, peer: '5000', phase: 'connected' },
};
const sample = {
  instanceId: 'caller',
  sipCallId: 'dialog',
  timestamp: 100,
  sent: 1,
  received: 0,
  rxEnabled: true,
  rxActive: true,
  final: false,
};
const initial = nextTraffic(undefined, sample);
const missing = nextTraffic(initial, { ...sample, timestamp: 1200, sent: 56 });
const key = trafficKey('caller', 'dialog');

it('opens the last call for playback after automatic unregister', () => {
  const onTrace = vi.fn();
  const ended: DeskLine = {
    ...line,
    registration: { ...line.registration!, status: 'removed' },
    call: { ...line.call!, phase: 'ended' },
  };
  render(
    <I18nProvider>
      <DnHeatmap lines={[ended]} tracks={{}} running={false} now={9001} onTrace={onTrace} />
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /^DN 0042/ }));
  expect(onTrace).toHaveBeenCalledWith('dialog', false, { instanceId: 'caller', registration: false });
});

it('does not flag the first sample, holds, disabled monitoring or a recovered stream', () => {
  expect(classify(line, initial, true, 1100)).toBe('connected');
  expect(classify(line, missing, true, 1200)).toBe('rtp');
  expect(classify({ ...line, call: { ...line.call!, phase: 'held' } }, missing, true, 1200)).toBe('held');
  expect(classify(line, { ...missing, rxEnabled: false }, true, 1200)).toBe('connected');
  expect(classify(line, nextTraffic(missing, { ...sample, timestamp: 1300, received: 1 }), true, 1300)).toBe('connected');
  expect(classify(line, missing, true, 9100)).toBe('expired');
  expect(classify(line, undefined, false, 2000)).not.toBe('connected');
});

it('opens the failing leg rather than an earlier successful call and isolates RTP by instance', () => {
  const onTrace = vi.fn();
  const lines = [
    line,
    { ...line, key: 'b', instanceId: 'other', dn: '0043', call: { ...line.call!, instanceId: 'other' } },
    { ...line, key: 'c', dn: '0044', registration: { ...line.registration!, status: 'failed' as const, code: 403 } },
    { ...line, key: 'd', dn: '0045', call: { ...line.call!, phase: 'failed' as const, errorCode: 486 } },
  ];
  render(
    <I18nProvider>
      <DnHeatmap lines={lines} tracks={{ [key]: missing }} running now={2000} onTrace={onTrace} />
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Issues only/ }));
  expect(screen.queryByRole('button', { name: /^DN 0043/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^DN 0042.*RTP/ }));
  expect(onTrace).toHaveBeenLastCalledWith('dialog', true, { instanceId: 'caller', registration: false });
  fireEvent.click(screen.getByRole('button', { name: /^DN 0044.*403/ }));
  expect(onTrace).toHaveBeenLastCalledWith('registration', false, { instanceId: 'caller', registration: true });
  fireEvent.click(screen.getByRole('button', { name: /^DN 0045.*486/ }));
  expect(onTrace).toHaveBeenLastCalledWith('dialog', false, { instanceId: 'caller', registration: false });
});

it('marks expired contacts even when no more SIP events arrive', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(8000);
    render(
      <I18nProvider>
        <DnHeatmap lines={[line]} tracks={{}} running onTrace={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByRole('button', { name: /^DN 0042.*In call/ })).toBeEnabled();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole('button', { name: /^DN 0042.*Expired/ })).toBeEnabled();
  } finally {
    vi.useRealTimers();
  }
});

it('finds a fault outside the visible page without rendering all configured DNs', () => {
  const { lines } = new DeskRun('run', [{ id: 'caller', startDn: '0000', endDn: '9999' }]).snapshot();
  lines[9999] = { ...lines[9999], call: { ...line.call!, phase: 'failed', errorCode: 503 } };
  render(
    <I18nProvider>
      <DnHeatmap lines={lines} tracks={{}} running now={2000} onTrace={vi.fn()} />
    </I18nProvider>,
  );
  expect(screen.getByRole('button', { name: /Issues only.*1/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^DN 9999/ })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '9999' } });
  expect(screen.getByRole('button', { name: /^DN 9999.*503/ })).toBeVisible();
});
