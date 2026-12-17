import { expect, it } from 'vitest';
import { observeRegistrar, recoverySummary, type RegistrarEvent, type Registrars } from './registrars';
import type { ActionLog } from '../execution/types/execution';
import { nextTraffic, trafficKey } from '../execution/lib/rtp-traffic';

const primary: RegistrarEvent = {
  scenarioId: 'operator-phone',
  logRunId: 'a',
  instanceId: '4000',
  host: '127.0.0.1',
  port: 5080,
  role: 'primary',
  policy: 'dual',
  active: true,
  status: 'registered',
  timestamp: 1000,
  reason: 'ready',
  expires: 60,
};
const dr: RegistrarEvent = { ...primary, port: 5081, role: 'secondary', active: false };
const track = nextTraffic(undefined, {
  instanceId: '4000',
  sipCallId: 'old',
  rxEnabled: true,
  rxActive: true,
  sent: 80,
  received: 90,
  final: false,
  timestamp: 1999,
});
const key = trafficKey('4000', 'old');
const baseline = { [key]: track };
it('keeps a DR answer observed after recovery but before a manual return to primary', () => {
  const events: RegistrarEvent[] = [
    primary,
    dr,
    { ...primary, active: false, status: 'failed', timestamp: 2000 },
    { ...dr, active: true, timestamp: 2100 },
    { ...primary, active: false, timestamp: 2500 },
    { ...primary, timestamp: 3500 },
    { ...dr, timestamp: 3500 },
  ];
  const state = events.reduce<Registrars>((s, event) => observeRegistrar(s, event, {}), {});
  expect(recoverySummary(state['4000'], [message(2600, 'new'), message(2800, 'new', 200)], {})).toMatchObject({
    answerMs: 800,
    restoredMs: 500,
    returnMs: 1500,
  });
  expect(
    recoverySummary(state['4000'], [message(3600, 'later'), message(3700, 'later', 200)], {})?.answerMs,
  ).toBeUndefined();
});
function message(timestamp: number, callId: string, responseCode?: number): ActionLog {
  return {
    id: String(timestamp),
    nodeId: '',
    instanceId: '4000',
    timestamp,
    source: 'sip',
    level: 'info',
    message: '',
    sipMessage: {
      direction: responseCode ? 'received' : 'sent',
      method: 'INVITE',
      messageType: responseCode ? 'response' : 'request',
      cseq: 2,
      callId,
      responseCode,
    },
  };
}
it('measures switch and new answer independently of a surviving call and retransmitted responses', () => {
  const changes = [
    primary,
    dr,
    { ...primary, active: false, status: 'failed' as const, timestamp: 2000 },
    { ...dr, active: true, timestamp: 2125 },
  ];
  const lines = changes.reduce<Registrars>((state, e) => observeRegistrar(state, e, baseline), {});
  const messages = [
    message(1500, 'old'),
    message(2200, 'old', 200),
    message(2250, 'new'),
    message(2300, 'other', 200),
    message(2600, 'new', 200),
  ];
  const summary = recoverySummary(lines['4000'], messages, { [key]: { ...track, received: 93 } });
  expect(summary).toMatchObject({ switchMs: 125, answerMs: 600, continued: 1, total: 1 });
  expect(recoverySummary(lines['4000'], messages.slice(0, 4), { [key]: track })).toMatchObject({
    answerMs: undefined,
    continued: 0,
  });
});
it('does not let a delayed transition roll back a newer route and rejects malformed events', () => {
  const current = observeRegistrar({}, primary, {});
  expect(observeRegistrar(current, { ...primary, status: 'failed', timestamp: 800 }, {})).toBe(current);
  expect(observeRegistrar(current, { ...dr, port: 0 }, {})).toBe(current);
  expect(observeRegistrar(current, { ...dr, role: 'other' }, {})).toBe(current);
});
