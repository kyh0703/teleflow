import { expect, it } from 'vitest';
import { observeProbe } from './pbx-monitor';

const a = { instanceId: '4000', scenarioId: 's', logRunId: 'r', role: 'primary', host: 'a.test', port: 5060,
  timestamp: 1, rttMs: 2000, code: 0, failures: 3, limit: 3, interval: 60, status: 'failed' };

it('keeps the latest result per target, including recovery, while ignoring old runs and malformed probes', () => {
  const first = observeProbe({}, a, 's', 'r');
  const b = { ...a, role: 'secondary', host: 'b.test', status: 'ok', failures: 0, code: 200 };
  const both = observeProbe(first, b, 's', 'r');
  const recovered = observeProbe(both, { ...a, status: 'recovered', failures: 0, code: 200, timestamp: 4 }, 's', 'r');
  expect(Object.values(recovered).map(history => history.map(row => row.status))).toEqual([['recovered', 'failed'], ['ok']]);
  expect(observeProbe(recovered, a, 's', 'r')).toBe(recovered);
  expect(observeProbe(recovered, { ...a, timestamp: 6 }, 's', 'other')).toBe(recovered);
  expect(observeProbe(recovered, { ...a, timestamp: 6, port: -1 }, 's', 'r')).toBe(recovered);
});
