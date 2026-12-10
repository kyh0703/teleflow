import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useRunEvents } from './use-run-logs';

const query = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ logApi: { queryEvents: query } }));
vi.mock('@wailsio/runtime', () => ({ Events: { On: vi.fn() } }));
afterEach(() => { vi.useRealTimers(); });

it('keeps older live events on the page and exposes overflow through the sequence cursor', async () => {
  vi.useFakeTimers();
  const event = { sequence: 1, timestamp: 1000, kind: 'backend', level: 'info', source: 'backend', nodeId: '', instanceId: '', message: 'Log line' };
  const run = { id: 'running', kind: 'run', scenarioId: 'scenario', scenarioName: 'Live calls', startedAt: 1000, outcome: 'running', eventCount: 499, dropped: 0, pinned: false };
  query.mockResolvedValueOnce({ events: Array.from({ length: 499 }, (_, index) => ({ ...event, sequence: index + 1 })), next: 0 });
  const { result } = renderHook(() => useRunEvents(run, {}));
  await act(async () => {});
  query.mockResolvedValueOnce({ events: [{ ...event, sequence: 500 }, { ...event, sequence: 501 }], next: 0 });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(result.current.events[0].sequence).toBe(1);
  expect(result.current.events.at(-1)?.sequence).toBe(500);
  expect(result.current.next).toBe(500);
  query.mockResolvedValueOnce({ events: [{ ...event, sequence: 501 }], next: 0 });
  await act(async () => { result.current.loadMore(); });
  expect(query).toHaveBeenLastCalledWith('running', expect.objectContaining({ after: 500 }));
  expect(result.current.events[0].sequence).toBe(501);
});
