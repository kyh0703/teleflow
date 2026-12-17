import { z } from 'zod';

const sample = z.object({
  instanceId: z.string().min(1), scenarioId: z.string().min(1), logRunId: z.string().optional(),
  role: z.enum(['primary', 'secondary']), host: z.string().min(1), port: z.number().int().min(1).max(65535),
  timestamp: z.number().int().positive(), rttMs: z.number().int().nonnegative(), code: z.number().int().min(0).max(699),
  failures: z.number().int().nonnegative(), limit: z.number().int().min(1).max(100), interval: z.number().int().min(1).max(86400),
  status: z.enum(['ok', 'warning', 'failed', 'recovered']),
});

type Probe = z.infer<typeof sample>;
export type ProbeState = Record<string, Probe[]>;

export function observeProbe(current: ProbeState, data: unknown, scenario: string | null, run?: string): ProbeState {
  const parsed = sample.safeParse(data);
  if (!parsed.success) return current;
  const event = parsed.data;
  if (event.scenarioId !== scenario || (run && event.logRunId !== run)) return current;
  const key = JSON.stringify([event.instanceId, event.role]);
  const history = current[key] ?? [];
  const last = history[0];
  if (last && last.timestamp >= event.timestamp) return current;
  return { ...current, [key]: [event, ...history.slice(0, 19)] };
}
