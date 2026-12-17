import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { PoolLoadMonitor, type PoolLoadSample } from './pool-load-monitor';

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});
afterAll(() => vi.unstubAllGlobals());

const poolId = 'pool-1';
const pools = [{ id: poolId, label: 'Phone Pool' }];
const runningSample = {
  poolId, elapsedMs: 1000, targetCps: 5, cps: 5, started: 5, active: 3, peakActive: 3, failed: 0, final: false,
  planned: 15, succeeded: 2, timedOut: 0, canceled: 0, notStarted: 10,
};

it('applies only valid limits to the selected live pool and leaves persisted history read-only', async () => {
  const update = vi.fn().mockRejectedValueOnce(new Error('Test finished')).mockResolvedValue(undefined);
  const sample = { ...runningSample, targetConcurrency: 4, maxCps: 1000, maxConcurrency: 15 };
  const second = { ...sample, poolId: 'second', targetCps: 7 };
  const history = new Map([[poolId, [sample]], [second.poolId, [second]]]);
  const options = [...pools, { id: 'second', label: 'Trunk Pool' }];
  const view = (running: boolean) => <I18nProvider><PoolLoadMonitor running={running} pools={options} history={history}
    onApply={update} /></I18nProvider>;
  const { rerender } = render(view(true));
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 't' });
  expect(screen.queryByRole('spinbutton')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Adjust load' }));
  const rate = screen.getByRole('spinbutton', { name: 'Target CPS' });
  const ceiling = screen.getByRole('spinbutton', { name: 'Concurrent calls' });
  const apply = screen.getByRole('button', { name: 'Apply load' });
  expect(rate).toHaveValue(7);
  fireEvent.change(rate, { target: { value: '1.5' } });
  expect(apply).toBeDisabled();
  fireEvent.change(rate, { target: { value: '10' } });
  fireEvent.change(ceiling, { target: { value: '16' } });
  expect(apply).toBeDisabled();
  fireEvent.change(ceiling, { target: { value: '1' } });
  expect(screen.getByText(/active calls will finish/i)).toBeVisible();
  fireEvent.click(apply);
  expect(await screen.findByRole('alert')).toHaveTextContent('Test finished');
  expect(update).toHaveBeenCalledWith('second', 10, 1);
  fireEvent.click(apply);
  expect(await screen.findByText('Load applied')).toBeVisible();
  rerender(view(false));
  expect(screen.queryByRole('spinbutton')).toBeNull();
});

it('preserves a draft CPS but uses the new stage’s untouched concurrency when applying it', async () => {
  const apply = vi.fn().mockResolvedValue(undefined);
  const sample = { ...runningSample, targetConcurrency: 4, maxCps: 20, maxConcurrency: 15, stage: 1 };
  const view = (point: PoolLoadSample) => <I18nProvider>
    <PoolLoadMonitor pools={pools} history={new Map([[poolId, [point]]])} running onApply={apply} />
  </I18nProvider>;
  const { rerender } = render(view(sample));
  fireEvent.click(screen.getByRole('button', { name: 'Adjust load' }));
  const slider = screen.getByRole('slider', { name: 'Target CPS' });
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  expect(screen.getByRole('spinbutton', { name: 'Target CPS' })).toHaveValue(6);
  fireEvent.click(screen.getByRole('button', { name: 'Increase Target CPS' }));
  expect(slider).toHaveAttribute('aria-valuenow', '7');
  rerender(view({ ...sample, elapsedMs: 2000, stage: 2, targetCps: 8, targetConcurrency: 9 }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply load' }));
  expect(await screen.findByText('Load applied')).toBeVisible();
  expect(apply).toHaveBeenCalledWith(poolId, 7, 9);
});

it('bounds total calls by the live pool capacity and the calls already started', async () => {
  const control = vi.fn().mockResolvedValue(undefined);
  const sample = { ...runningSample, maxTotal: 40 };
  const view = (point: PoolLoadSample) => <I18nProvider>
    <PoolLoadMonitor pools={pools} history={new Map([[poolId, [point]]])} running onControl={control} />
  </I18nProvider>;
  const { rerender } = render(view(sample));
  fireEvent.click(screen.getByRole('button', { name: 'Adjust load' }));
  const total = screen.getByRole('spinbutton', { name: 'Total calls' });
  const save = screen.getByRole('button', { name: 'Apply total' });
  fireEvent.change(total, { target: { value: '41' } });
  expect(save).toBeDisabled();
  fireEvent.blur(total);
  expect(total).toHaveValue(40);
  fireEvent.change(total, { target: { value: '7' } });
  rerender(view({ ...sample, elapsedMs: 2000, started: 8, notStarted: 7 }));
  expect(save).toBeDisabled();
  fireEvent.change(total, { target: { value: '20' } });
  fireEvent.click(save);
  expect(await screen.findByText('Total updated')).toBeVisible();
  expect(control).toHaveBeenCalledWith(poolId, 'total', 20);
});

it('retries a rejected pause, resumes the paused pool and stops offering changes during drain', async () => {
  const control = vi.fn().mockRejectedValueOnce(new Error('Pool unavailable')).mockResolvedValue(undefined);
  const view = (point: PoolLoadSample) => <I18nProvider>
    <PoolLoadMonitor pools={pools} history={new Map([[poolId, [point]]])} running onControl={control} />
  </I18nProvider>;
  const { rerender } = render(view(runningSample));
  const pause = screen.getByRole('button', { name: 'Pause' });
  fireEvent.click(pause);
  expect(await screen.findByRole('alert')).toHaveTextContent('Pool unavailable');
  fireEvent.click(pause);
  expect(await screen.findByText('New calls paused')).toBeVisible();
  expect(control).toHaveBeenLastCalledWith(poolId, 'pause', 0);
  rerender(view({ ...runningSample, paused: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  expect(await screen.findByText('New calls resumed')).toBeVisible();
  expect(control).toHaveBeenLastCalledWith(poolId, 'resume', 0);
  rerender(view({ ...runningSample, paused: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Drain' }));
  expect(await screen.findByText('Drain requested')).toBeVisible();
  expect(control).toHaveBeenLastCalledWith(poolId, 'drain', 0);
  rerender(view({ ...runningSample, draining: true, maxTotal: 40 }));
  expect(screen.queryByRole('button', { name: /Pause|Resume|Drain/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
});

it('excludes pending INVITEs from ASR and NER, and distinguishes unmeasured metrics from measured zero', () => {
  const show = vi.fn();
  const pending = {
    ...runningSample, loadMeasured: true, invites: 5, resolved: 0, answered: 0, ner: 0, pddMs: 0, pddSamples: 0,
    rtpSamples: 0, lossPercent: 0, jitterMs: 0, ended: 0, meanTalkMs: 0,
  };
  const measured = {
    ...pending, elapsedMs: 2000, started: 10, invites: 10, resolved: 8, answered: 4, ner: 6,
    rtpSamples: 3, pddSamples: 4, ended: 2, meanTalkMs: 2500, cpuPercent: 0, rssBytes: 3145728,
    residentBytes: 1572864, networkMeasured: true, txBps: 1250000, rxBps: 0, txBytes: 1048576, rxBytes: 512,
    codes: { '200': 4, '486': 2 }, lastFailedCallId: 'failed-2@lab',
  };
  render(<I18nProvider>
    <PoolLoadMonitor pools={pools} history={new Map([[poolId, [pending, measured]]])} running={false} onShowCall={show} />
  </I18nProvider>);
  const metric = (name: string) => screen.getByText(name).nextElementSibling;
  expect(metric('ASR')).toHaveTextContent('50%');
  expect(metric('NER')).toHaveTextContent('75%');
  expect(metric('PDD')).toHaveTextContent('0 ms');
  expect(metric('RTP loss')).toHaveTextContent('0%');
  expect(metric('CPU')).toHaveTextContent('0%');
  expect(metric('Peak RSS')).toHaveTextContent('3 MiB');
  expect(metric('Current RSS')).toHaveTextContent('1.5 MiB');
  expect(metric('TX')).toHaveTextContent('1.25 Mbps');
  expect(metric('RX')).toHaveTextContent('0 bps');
  expect(screen.getByText('TX 1 MiB')).toBeVisible();
  expect(screen.getByText('RX 512 B')).toBeVisible();
  expect(screen.getByText('486').parentElement).toHaveTextContent(/486.*2.*33\.3%/);
  fireEvent.click(screen.getByRole('button', { name: /failed-2@lab/ }));
  expect(show).toHaveBeenCalledWith('failed-2@lab');
  fireEvent.keyDown(screen.getByRole('slider', { name: 'Load sample' }), { key: 'Home' });
  for (const name of ['ASR', 'NER', 'PDD', 'RTP loss', 'CPU', 'Current RSS', 'TX', 'RX']) {
    expect(metric(name)).toHaveTextContent('—');
  }
  expect(screen.queryByText('Peak RSS')).not.toBeInTheDocument();
  expect(screen.queryByText('486')).not.toBeInTheDocument();
});

it('keeps a selected instant while a live chart rolls forward and lets the operator return to the latest sample', () => {
  const points = [1, 2, 3, 4].map(n => ({ ...runningSample, loadMeasured: true, elapsedMs: n * 1000, inviteCps: n + 10 }));
  const view = (samples: PoolLoadSample[]) => <I18nProvider>
    <PoolLoadMonitor pools={pools} history={new Map([[poolId, samples]])} running />
  </I18nProvider>;
  const { rerender } = render(view(points.slice(0, 3)));
  const slider = screen.getByRole('slider', { name: 'Load sample' });
  fireEvent.keyDown(slider, { key: 'ArrowLeft' });
  rerender(view(points.slice(1)));
  const rates = within(screen.getByRole('img', { name: 'Measured CPS' }).closest('figure')!);
  expect(rates.getByText('12')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Latest' }));
  expect(rates.getByText('14')).toBeVisible();
});

it('zooms the shared time axis without changing the latest counters', () => {
  const samples = [0, 15, 40, 52, 65].map(n => ({ ...runningSample, elapsedMs: n * 1000, started: n }));
  render(<I18nProvider><PoolLoadMonitor pools={pools} history={new Map([[poolId, samples]])} running /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: '30 s' }));
  const timeline = screen.getByRole('slider', { name: 'Load sample' });
  fireEvent.keyDown(timeline, { key: 'Home' });
  expect(timeline).toHaveAttribute('aria-valuetext', expect.stringContaining('40 s'));
  expect(screen.getByText('Started 65')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  fireEvent.keyDown(screen.getByRole('slider', { name: 'Load sample' }), { key: 'Home' });
  expect(screen.getByRole('slider', { name: 'Load sample' }).getAttribute('aria-valuetext')).toMatch(/^0 s/);
});

it('keeps the last sampled rates separate from the final cumulative counters', () => {
  const interval = { ...runningSample, loadMeasured: true, invites: 4, inviteCps: 3.5, answerCps: 2.5 };
  const final = {
    ...interval, elapsedMs: 1050, started: 6, active: 0, succeeded: 6, notStarted: 9,
    invites: 5, resolved: 5, answered: 5, cps: 0, inviteCps: 0, answerCps: 0, final: true,
  };
  render(<I18nProvider>
    <PoolLoadMonitor running={false} pools={pools} history={new Map([[poolId, [interval, final]]])} />
  </I18nProvider>);
  expect(screen.getByText('INVITEs').nextElementSibling).toHaveTextContent('5');
  expect(screen.getByText('INVITE').nextElementSibling).toHaveTextContent('3.5');
  expect(screen.getByText('Answers').nextElementSibling).toHaveTextContent('2.5');
  expect(screen.getByText('ASR').nextElementSibling).toHaveTextContent('100%');
});

it('shows planned slots during sampling and disjoint outcomes only when the pool finishes', () => {
  const { rerender } = render(<I18nProvider>
    <PoolLoadMonitor pools={pools} history={new Map([[poolId, [runningSample]]])} running />
  </I18nProvider>);
  expect(screen.getByText(/Planned 15/)).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Final pool outcomes' })).not.toBeInTheDocument();

  const final = {
    ...runningSample, elapsedMs: 2000, cps: 5, started: 10, active: 0, failed: 1, final: true,
    succeeded: 6, timedOut: 0, canceled: 3, notStarted: 5,
  };
  rerender(<I18nProvider>
    <PoolLoadMonitor pools={pools} history={new Map([[poolId, [runningSample, final]]])} running />
  </I18nProvider>);

  const outcomes = within(screen.getByRole('region', { name: 'Final pool outcomes' }));
  for (const [label, count] of [['Succeeded', '6'], ['Failed', '1'], ['Timed out', '0'], ['Canceled', '3'], ['Not started', '5']]) {
    expect(outcomes.getByText(label).nextElementSibling?.textContent).toBe(count);
  }
});

it.each([
  ['missing', {}],
  ['null', { planned: null, succeeded: null, timedOut: null, canceled: null, notStarted: null }],
  ['generated defaults', { loadMeasured: false, invites: 0, inviteCps: 0, connected: 0, cpuPercent: 0, rssBytes: 0 }],
])('keeps stored charts readable when modern counters are %s', (_, counters) => {
  const legacy = { poolId, elapsedMs: 1000, targetCps: 5, cps: 4, started: 4, active: 0, peakActive: 2, failed: 1, final: true, ...counters };
  render(<I18nProvider>
    <PoolLoadMonitor pools={pools} history={new Map([[poolId, [legacy]]])} running={false} title="Pool load" />
  </I18nProvider>);

  const monitor = within(screen.getByRole('region', { name: 'Pool load' }));
  expect(monitor.getByText('Started 4')).toBeVisible();
  expect(monitor.getByRole('img', { name: 'Failed pool runs' })).toBeVisible();
  expect(monitor.getByText('INVITE').nextElementSibling).toHaveTextContent('—');
  expect(monitor.getByText('CPU').nextElementSibling).toHaveTextContent('—');
  expect(monitor.queryByText(/Planned/)).not.toBeInTheDocument();
  expect(monitor.queryByRole('region', { name: 'Final pool outcomes' })).not.toBeInTheDocument();
});
