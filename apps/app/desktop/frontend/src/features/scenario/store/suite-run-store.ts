import { create } from 'zustand';
import { Events } from '@wailsio/runtime';
import { registerApprovalFor } from '@/features/register-profiles/approval';
import { RunScenarioTestSuite, StopScenarioTestSuite } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import type { Item, Step, Summary } from '../../../../bindings/teleflow/internal/app/execution/testsuite/models';
import type { ScenarioListItem } from '../hooks/use-scenario-api';
import { recordSuiteRun } from '../components/suite-storage';

export type SavedScenario = Pick<ScenarioListItem, 'id' | 'name'>;
export type SuiteRunPhase = 'saving' | 'running' | 'stopping' | 'complete' | 'stopped';
export type SuiteRun = {
  id: string;
  savedSuiteId: string;
  scenarios: readonly SavedScenario[];
  items: readonly Item[];
  steps: readonly (Step | undefined)[];
  phase: SuiteRunPhase;
  stopError?: string;
  comparisonFailed?: boolean;
};

type SuiteStepEvent = { suiteId: string; index: number; step: Step };

export function approveSuiteItems(
  items: readonly Item[],
  stored: ReadonlyMap<string, { flowSha256: string }>,
): Promise<Item[]> {
  return Promise.all(items.map(async ({ registerApproval: _previous, ...item }) => {
    if (item.localOnly) return item;
    const registerApproval = await registerApprovalFor({
      scenarioId: item.scenarioId,
      flowSha256: stored.get(item.scenarioId)?.flowSha256 ?? '',
    });
    return registerApproval ? { ...item, registerApproval } : item;
  }));
}

type SuiteRunState = {
  run: SuiteRun | null;
  error: string;
  start: (input: {
    savedSuiteId: string;
    scenarios: readonly SavedScenario[];
    prepare: () => Promise<Item[]>;
    onFinished?: () => void;
  }) => Promise<Summary | null>;
  stop: () => Promise<void>;
  reset: () => void;
};

export function suiteRunPending(run: SuiteRun | null): boolean {
  return !!run && (run.phase === 'saving' || run.phase === 'running' || run.phase === 'stopping');
}

export const useSuiteRunStore = create<SuiteRunState>()((set, get) => ({
  run: null,
  error: '',
  start: async ({ savedSuiteId, scenarios, prepare, onFinished }) => {
    if (suiteRunPending(get().run)) return null;
    const id = crypto.getRandomValues(new Uint32Array(2)).join('-');
    set({
      error: '',
      run: { id, savedSuiteId, scenarios, items: [], steps: [], phase: 'saving' },
    });
    const unsubscribe = Events.On('scenario:suite-step', ({ data }) => {
      const update = data as SuiteStepEvent;
      set((state) => {
        if (!state.run || state.run.id !== update.suiteId) return state;
        const steps = state.run.steps.slice();
        steps[update.index] = update.step;
        return { run: { ...state.run, steps } };
      });
    });
    try {
      const items = await prepare();
      set((state) => state.run?.id === id
        ? { run: { ...state.run, items, phase: 'running' } }
        : state);
      const summary = await RunScenarioTestSuite(id, items);
      set((state) => state.run?.id === id
        ? { run: { ...state.run, items, steps: summary.results, phase: summary.stopped ? 'stopped' : 'complete' } }
        : state);
      if (savedSuiteId) {
        try {
          recordSuiteRun(savedSuiteId, summary, items, scenarios);
        } catch {
          set((state) => state.run?.id === id
            ? { run: { ...state.run, comparisonFailed: true } }
            : state);
        }
      }
      onFinished?.();
      return summary;
    } catch (cause) {
      set((state) => state.run?.id === id
        ? { run: null, error: cause instanceof Error ? cause.message : String(cause) }
        : state);
      return null;
    } finally {
      unsubscribe();
    }
  },
  stop: async () => {
    const run = get().run;
    if (!run || run.phase !== 'running') return;
    set({ run: { ...run, phase: 'stopping', stopError: undefined } });
    try {
      await StopScenarioTestSuite(run.id);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      set((state) => state.run?.id === run.id && state.run.phase === 'stopping'
        ? { run: { ...state.run, phase: 'running', stopError: message } }
        : state);
    }
  },
  reset: () => set({ run: null, error: '' }),
}));
