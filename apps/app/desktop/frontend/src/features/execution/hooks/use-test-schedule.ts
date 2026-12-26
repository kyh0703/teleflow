import { useMutation } from '@tanstack/react-query';
import { sendMonitorAlert } from '@/features/alerts/monitor-alerts';
import { registerProfileErrorKey } from '@/features/register-profiles/api';
import { registerApprovalFor, sha256Hex } from '@/features/register-profiles/approval';
import type { RegisterApproval } from '@/features/register-profiles/types';
import { useScenarioStore } from '@/features/scenario/store/scenario-store';
import type { StartPoolNodeData } from '@/features/scenario/builder/types/scenario';
import { useAppSettingsStore } from '@/features/settings/store/app-settings-store';
import queryClient, { runTransientMutation } from '@/lib/query-client';
import { createStore } from '@/lib/store';
import { IsRunning, RunScheduledScenarioTest } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import type { Outcome } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { useExecutionStore } from '../store/execution-store';

export interface ScheduleScope {
  scenarioId: string;
  scenarioName: string;
}

export type ScheduleLoadProfile = {
  id: string; label: string; cps: string; concurrent: string; total: string;
  endpoint?: string;
  settings?: Pick<StartPoolNodeData, 'cps' | 'maxCall' | 'concurrencyCall' | 'continueOnCallFailure' | 'loadPlan'>;
}[];

interface ApprovedSchedule extends ScheduleScope {
  loadProfile: ScheduleLoadProfile;
  minutes: number;
  input: string;
  checks: string[];
  gate: string;
  digest: string;
  approval: RegisterApproval | null;
}

type ScheduleFailure = ScheduleScope & {
  kind: 'failed';
  at: number;
  runId: string;
  testRunId?: number;
  unsaved?: Outcome;
  deliveryError?: boolean;
};

interface ScheduleState {
  active?: ApprovedSchedule;
  nextAt: number;
  live?: { scenarioId: string; runId: string; outcome: Promise<Outcome>; loadProfile: ScheduleLoadProfile };
  notice?: ScheduleFailure | (ScheduleScope & { at: number; kind: 'changed' | 'notStarted'; registerError?: string });
  review?: ScheduleFailure;
}

export const useTestSchedule = createStore<ScheduleState>(() => ({ nextAt: 0 }), { name: 'test-schedule' });
export const testWorkKey = ['scenario-test'] as const;

export function parseExpectationLines(values: string) {
  return values.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function stopSchedule(scope: ScheduleScope, reason?: 'changed' | 'notStarted', registerError?: string) {
  const { active, notice } = useTestSchedule.getState();
  if (active && active !== scope) return;
  useTestSchedule.setState({
    active: undefined, nextAt: 0,
    notice: reason
      ? { scenarioId: scope.scenarioId, scenarioName: scope.scenarioName, kind: reason, at: Date.now(), registerError }
      : notice,
  });
}

export function useApproveSchedule(scenarioId: string, prepare: () => Promise<string | undefined>) {
  return useMutation({
    mutationKey: [...testWorkKey, 'prepare'],
    mutationFn: async (): Promise<{ digest: string; approval: RegisterApproval | null } | undefined> => {
      const profiles = useAppSettingsStore.getState().pbxInstances;
      let edited = false;
      const unsubscribe = useScenarioStore.subscribe(state => state.saveStatusByScenarioId[scenarioId], status => {
        if (status === 'modified') edited = true;
      });
      try {
        const flow = await prepare();
        if (flow === undefined) return;
        const digest = await sha256Hex(flow);
        const approval = await registerApprovalFor({ scenarioId, flowSha256: digest });
        if (edited || profiles !== useAppSettingsStore.getState().pbxInstances || useScenarioStore.getState().dirtyByScenarioId[scenarioId]) return;
        return { digest, approval };
      } finally {
        unsubscribe();
      }
    },
  }, queryClient);
}

export function executeTestRun<T>(source: 'manual' | 'scheduled', scenarioId: string, mutationFn: () => Promise<T>) {
  return runTransientMutation([...testWorkKey, source, scenarioId], mutationFn);
}

async function runScheduledTest(plan: ApprovedSchedule) {
  const { scenarioId, scenarioName, checks, gate, digest, approval } = plan;
  if (await IsRunning() || useTestSchedule.getState().active !== plan || useExecutionStore.getState().status === 'running') return;
  const state = useScenarioStore.getState();
  if (state.dirtyByScenarioId[scenarioId]) return stopSchedule(plan, 'changed');
  if (state.saveStatusByScenarioId[scenarioId] === 'saving') return;
  const runId = crypto.getRandomValues(new Uint32Array(2)).join('-');
  useExecutionStore.getState().actions.reset({ clearInspection: false });
  const outcome = RunScheduledScenarioTest(scenarioId, checks, gate, runId, digest, approval);
  useTestSchedule.setState({ live: { scenarioId, runId, outcome, loadProfile: plan.loadProfile } });
  try {
    const next = await outcome;
    if (useTestSchedule.getState().live?.runId !== runId) return;
    if (!next.historyError) void queryClient.invalidateQueries({ queryKey: ['dashboard', 'tests'] });
    if (next.result.passed || next.result.execution === 'stopped') return;
    const at = Date.now();
    const testRunId = next.historyError ? undefined : next.testRunId;
    const notice: ScheduleFailure = { scenarioId, scenarioName, at, runId, kind: 'failed', testRunId, unsaved: testRunId ? undefined : next };
    useTestSchedule.setState({ notice });
    void sendMonitorAlert({ kind: 'schedule', runId: next.logRunId, at }).catch(() => {
      if (useTestSchedule.getState().notice === notice) useTestSchedule.setState({ notice: { ...notice, deliveryError: true } });
    });
  } finally {
    if (useTestSchedule.getState().live?.runId === runId) useTestSchedule.setState({ live: undefined });
  }
}

export function startSchedule(plan: ApprovedSchedule) {
  const { active, notice } = useTestSchedule.getState();
  if (active) return;
  const delay = plan.minutes * 60_000;
  function tick() {
    if (useTestSchedule.getState().active !== plan) return;
    timer = window.setTimeout(tick, delay);
    useTestSchedule.setState({ nextAt: Date.now() + delay });
    if (queryClient.isMutating({ mutationKey: testWorkKey }) || useExecutionStore.getState().status === 'running') return;
    void executeTestRun('scheduled', plan.scenarioId, () => runScheduledTest(plan)).catch((error: unknown) => {
      if (useTestSchedule.getState().active !== plan) return;
      const message = error instanceof Error ? error.message : String(error);
      const profileProblem = registerProfileErrorKey(error);
      if (profileProblem === 'changed' || profileProblem === 'required' || profileProblem === 'unmatched') {
        stopSchedule(plan, 'changed', message);
      } else if (message !== 'scenario already running') stopSchedule(plan, 'notStarted');
    });
  }

  let timer = window.setTimeout(tick, delay);
  const leave = () => useTestSchedule.setState(useTestSchedule.getInitialState(), true);
  window.addEventListener('pagehide', leave);
  const stopProfiles = useAppSettingsStore.subscribe(state => state.pbxInstances, () => stopSchedule(plan, 'changed'));
  const stopDirty = useScenarioStore.subscribe(state => state.dirtyByScenarioId[plan.scenarioId], dirty => {
    if (dirty) stopSchedule(plan, 'changed');
  });
  const release = useTestSchedule.subscribe(state => state.active, current => {
    if (current === plan) return;
    window.clearTimeout(timer);
    window.removeEventListener('pagehide', leave);
    stopProfiles();
    stopDirty();
    release();
  });
  useTestSchedule.setState({ active: plan, nextAt: Date.now() + delay, notice: notice?.kind === 'failed' ? notice : undefined });
}
