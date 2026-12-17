import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { I18nProvider } from '@/lib/i18n/provider';
import { nextTraffic, trafficKey } from '../execution/lib/rtp-traffic';
import { useExecutionStore } from '../execution/store/execution-store';
import { logApi } from '../logs/api';
import { PhoneRecordings } from './phone-recordings';
import { chooseOption } from '@/test/choose-option';

const run = {
  id: 'first',
  scenarioId: 'operator-phone',
  scenarioName: 'Softphone',
  startedAt: 2000,
  kind: 'run',
  outcome: 'stopped',
  eventCount: 10,
  dropped: 0,
  pinned: false,
};
afterEach(() => {
  useExecutionStore.getState().actions.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('offers the saved stereo audio only for the selected session and extension', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ duration: 1, rx: [0, 0.5], tx: [1, 0] }));
  vi.spyOn(logApi, 'listRuns').mockResolvedValue({ runs: [run, { ...run, id: 'empty', startedAt: 1000 }] });
  vi.spyOn(logApi, 'getRun').mockImplementation(async (id) => ({
    ...run,
    id,
    recordings:
      id === 'first'
        ? [{ id: 'r1', instanceId: '4000', sipCallId: 'wire', startedAt: 2100, url: '/call-audio/line.wav' }]
        : [],
  }));
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <PhoneRecordings />
      </I18nProvider>
    </QueryClientProvider>,
  );
  const audio = await screen.findByLabelText('4000 Play call recording');
  fireEvent.click(screen.getByRole('button', { name: 'RX' }));
  expect(audio).toHaveAttribute('src', '/call-audio/line.wav?channel=rx');
  await chooseOption(screen.getByLabelText('Phone session'), /empty/);
  expect(await screen.findByText('No recordings in this session.')).toBeVisible();
  expect(audio).not.toBeInTheDocument();
});

it('returns from an archive to the exact current call when the operator requests playback', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ duration: 1, rx: [0], tx: [1] }));
  vi.spyOn(logApi, 'listRuns').mockResolvedValue({ runs: [run] });
  vi.spyOn(logApi, 'getRun').mockResolvedValue({ ...run, recordings: [] });
  const id = trafficKey('6000', 'wire');
  useExecutionStore.setState({
    activeScenarioId: 'operator-phone',
    logRunId: 'live',
    rtpTraffic: {
      [id]: nextTraffic(undefined, {
        instanceId: '6000', sipCallId: 'wire', timestamp: 5000, received: 12, sent: 9,
        rxEnabled: true, rxActive: false, final: true, recording: 'ready',
        recordingStartedAt: 4000, recordingUrl: '/call-audio/current.wav',
      }),
    },
  });
  const view = (cue?: { id: string; seconds: number }) => (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <PhoneRecordings cue={cue} />
      </I18nProvider>
    </QueryClientProvider>
  );
  const ui = render(view());
  await chooseOption(screen.getByLabelText('Phone session'), /first/);
  await screen.findByText('No recordings in this session.');
  ui.rerender(view({ id, seconds: 0 }));
  expect(await screen.findByLabelText('6000 Play call recording')).toHaveAttribute('src', '/call-audio/current.wav');
  expect(screen.getByLabelText('Phone session')).toHaveTextContent('Current session');
});
