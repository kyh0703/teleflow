import { z } from 'zod';
import { workspaceStorageKey } from '@/features/workspaces/storage';
import type { Item, Summary } from '../../../../bindings/teleflow/internal/app/execution/testsuite/models';

const id = z.string().min(1);
const selection = z.object({
  id,
  name: z.string(),
  enabled: z.boolean().default(true),
  autoExpectations: z.boolean().optional(),
  expectations: z.string(),
  gate: z.string(),
  localOnly: z.boolean().optional(),
});
const uniqueIds = (values: { id: string }[]) => new Set(values.map((value) => value.id)).size === values.length;
const suites = z.array(z.object({
  id,
  name: z.string().min(1),
  selection: z.array(selection).min(1).refine(uniqueIds),
})).refine(uniqueIds);

const state = z.enum(['passed', 'failed', 'error', 'stopped', 'not-run']);
const measurement = z.number().nullable();
const runScenario = z.object({
  id,
  name: z.string(),
  expectations: z.array(z.string()),
  gate: z.string(),
  state,
  asr: measurement,
  p95: measurement,
  loss: measurement,
  jitter: measurement,
  mos: measurement,
});
const runs = z.array(z.object({
  id,
  finishedAt: z.number().int().nonnegative(),
  stopped: z.boolean(),
  scenarios: z.array(runScenario).min(1).refine(uniqueIds),
})).refine(uniqueIds);

export type Selection = z.infer<typeof selection>;
export type SavedSuite = z.infer<typeof suites>[number];
export type SuiteRunSnapshot = z.infer<typeof runs>[number];
export type SuiteScenarioSnapshot = z.infer<typeof runScenario>;

const presetKey = workspaceStorageKey('teleflow-test-suites');
const runKey = (suiteId: string) => workspaceStorageKey(`teleflow-test-suite-runs:${suiteId}`);

export function loadSavedSuites(): SavedSuite[] {
  return suites.parse(JSON.parse(localStorage.getItem(presetKey) ?? '[]'));
}

export function storeSavedSuites(entries: SavedSuite[]) {
  localStorage.setItem(presetKey, JSON.stringify(entries));
}

export function loadSuiteRuns(suiteId: string): SuiteRunSnapshot[] {
  return runs.parse(JSON.parse(localStorage.getItem(runKey(suiteId)) ?? '[]'));
}

export function recordSuiteRun(suiteId: string, summary: Summary, items: readonly Item[], names: readonly { name: string }[]) {
  const steps = new Map(summary.results.map((step) => [step.scenarioId, step]));
  const run: SuiteRunSnapshot = {
    id: summary.suiteId,
    finishedAt: Date.now(),
    stopped: summary.stopped,
    scenarios: items.map((item, index) => {
      const step = steps.get(item.scenarioId);
      const metrics = step?.outcome?.result.metrics;
      return {
        id: item.scenarioId,
        name: names[index].name,
        expectations: item.expectations,
        gate: item.gate,
        state: step ? state.parse(step.state) : 'not-run',
        asr: metrics?.asr ?? null,
        p95: metrics?.p95 ?? null,
        loss: metrics?.rtp?.lossPercent ?? null,
        jitter: metrics?.rtp?.jitterMs ?? null,
        mos: metrics?.rtp?.mos ?? null,
      };
    }),
  };
  const previous = loadSuiteRuns(suiteId);
  localStorage.setItem(runKey(suiteId), JSON.stringify([run, ...previous.slice(0, 19)]));
}
