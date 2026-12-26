import { beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import type { RegistrationSummary } from '@/features/execution/types/execution';
import { sha256Hex } from '@/features/register-profiles/approval';
import type { RegisterProfile, RegisterProfileDetail } from '@/features/register-profiles/types';
import { normalizePbxInstance } from '@/features/settings/store/app-settings-store';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { formatMessage, getTranslations } from '@/lib/i18n/messages';
import queryClient from '@/lib/query-client';
import { Result } from '../../../bindings/teleflow/internal/app/execution/sipcheck/models';
import { Outcome } from '../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { REGISTER_FAILURE_LIMIT, runRegisterCheck } from './register-check';
import { useDeskSession } from './session';

const engine = vi.hoisted(() => ({
  run: vi.fn<(name: string, flow: string, checks: string[], runId: string, approval: unknown) => Promise<Outcome>>(),
  stop: vi.fn<(runId: string) => Promise<void>>(),
}));
const vault = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  RunDeskTest: engine.run,
  StopMonitoredTest: engine.stop,
}));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({ ListRegisterProfiles: vault.list }));
vi.mock('@/features/execution/hooks/use-test-schedule', () => ({
  executeTestRun: (_source: string, _scenarioId: string, run: () => Promise<unknown>) => run(),
}));

const lab: RegisterProfile = {
  id: 'lab', revision: 'lab-r1', name: 'Lab', hasDefault: false, defaultAuthId: '', dnCount: 6,
};
const uat: RegisterProfile = { ...lab, id: 'uat', revision: 'uat-r1', name: 'UAT' };
const detail: RegisterProfileDetail = {
  ...lab,
  defaultHasPassword: false,
  accounts: [
    { dn: '0201', authId: '', hasPassword: true },
    { dn: '0200', authId: 'alice', hasPassword: true },
    { dn: 'front-desk', authId: '', hasPassword: true },
  ],
  ranges: [{ startDn: '1000', endDn: '1002', hasPassword: true }],
};
const pbx = normalizePbxInstance({ id: 'pbx-1', name: 'Main PBX', host: '10.0.0.5' }, 0);
const stopped = new Outcome({ logRunId: 'archive', result: new Result({ execution: 'stopped', passed: false }) });
const flowSchema = z.object({
  nodes: z.array(z.object({ id: z.string(), type: z.string(), data: z.record(z.string(), z.unknown()) })),
});

function poolsOf(flow: string) {
  return flowSchema.parse(JSON.parse(flow)).nodes.filter((node) => node.type === 'phonePool');
}

function report(scenarioId: string, pools: Record<string, boolean>) {
  const registrations: Record<string, RegistrationSummary> = {};
  for (const [instanceId, done] of Object.entries(pools)) {
    registrations[instanceId] = { instanceId, total: 2, registered: done ? 2 : 1, failed: 0, done, items: {} };
  }
  useExecutionStore.setState({ registrationScenarioId: scenarioId, registrations });
}

async function started() {
  await vi.waitFor(() => expect(engine.run).toHaveBeenCalledTimes(1));
  const [name, flow, checks, runId, approval] = engine.run.mock.calls[0];
  return { name, flow, checks, runId, approval, scenarioId: `desk-${runId}` };
}

beforeEach(() => {
  engine.run.mockReset().mockResolvedValue(stopped);
  engine.stop.mockReset().mockResolvedValue(undefined);
  vault.list.mockReset().mockResolvedValue([lab, uat]);
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
  useDeskSession.setState({ run: undefined, error: undefined });
  useExecutionStore.setState(useExecutionStore.getInitialState(), true);
});

it('registers every numeric DN block as its own pool on the chosen PBX with that profile and stops once all reported done', async () => {
  const run = Promise.withResolvers<Outcome>();
  engine.run.mockReturnValue(run.promise);
  const check = runRegisterCheck({ profile: detail, pbx, locale: 'en' });
  const { name, flow, checks, runId, approval, scenarioId } = await started();

  expect(name).toBe('Registration test · Lab · Main PBX');
  expect(checks).toEqual(['REGISTER=200']);
  const pools = poolsOf(flow);
  expect(pools.map(({ data }) => [data.startDn, data.endDn, data.registerAuth, data.pbxHost])).toEqual([
    ['0200', '0201', true, '10.0.0.5'],
    ['1000', '1002', true, '10.0.0.5'],
  ]);
  expect(flowSchema.parse(JSON.parse(flow)).nodes.some((node) => node.type === 'command')).toBe(false);
  expect(approval).toEqual({
    workspaceId: 'workspace-a', flowSha256: await sha256Hex(flow), profileId: 'lab', revision: 'lab-r1',
  });

  const [first, second] = pools.map((pool) => pool.id);
  report('another-run', { [first]: true, [second]: true });
  report(scenarioId, { [first]: true, [second]: false });
  expect(engine.stop).not.toHaveBeenCalled();
  report(scenarioId, { [first]: true, [second]: true });
  report(scenarioId, { [first]: true, [second]: true });
  expect(engine.stop.mock.calls).toEqual([[runId]]);

  run.resolve(stopped);
  await expect(check).resolves.toBeUndefined();
  expect(useDeskSession.getState().run).toBeUndefined();
  expect(useExecutionStore.getState().registrations[second]).toMatchObject({ registered: 2, done: true });
});

it('stops a run that failed after starting, even when the engine has already dropped it', async () => {
  const run = Promise.withResolvers<Outcome>();
  engine.run.mockReturnValue(run.promise);
  engine.stop.mockRejectedValue(new Error('test desk run is no longer active'));
  const check = runRegisterCheck({ profile: detail, pbx, locale: 'en' });
  const { runId } = await started();

  useExecutionStore.setState({ status: 'failed' });
  expect(engine.stop.mock.calls).toEqual([[runId]]);
  run.resolve(new Outcome({ result: new Result({ execution: 'failed', passed: false }) }));
  await expect(check).resolves.toBeUndefined();
});

it('rejects with the reason in the user language when the engine refuses to start', async () => {
  engine.run.mockRejectedValue(new Error('register_profile_unmatched: 0201, 1002'));

  await expect(runRegisterCheck({ profile: detail, pbx, locale: 'ko' })).rejects.toThrow(
    formatMessage(getTranslations('ko').registerProfiles.errors.unmatched, { dns: '0201, 1002' }),
  );
  expect(engine.stop).not.toHaveBeenCalled();
  expect(useDeskSession.getState().run).toBeUndefined();
});

it('rejects when the PBX refuses a DN and keeps the reported results readable', async () => {
  const run = Promise.withResolvers<Outcome>();
  engine.run.mockReturnValue(run.promise);
  const check = runRegisterCheck({ profile: detail, pbx, locale: 'en' });
  const { scenarioId } = await started();
  const refused: RegistrationSummary = {
    instanceId: 'caller', total: 2, registered: 1, failed: 1, done: true,
    items: {
      '0201': { dn: '0201', status: 'failed', code: 403, reason: 'Forbidden', authUser: '0201', registrar: '10.0.0.5:5060', expires: 0 },
    },
  };
  useExecutionStore.setState({ registrationScenarioId: scenarioId, registrations: { caller: refused } });
  run.reject(new Error('instance caller register failed: register failed for DN 0201: 403 Forbidden password=hunter2'));

  await expect(check).rejects.toThrow(/DN 0201: 403 Forbidden/);
  await expect(check).rejects.not.toThrow(/hunter2/);
  expect(useExecutionStore.getState().registrations.caller).toBe(refused);
  expect(useDeskSession.getState().run).toBeUndefined();
});

it('rejects without starting when the profile has no numeric DN to register', async () => {
  const wildcard = { ...detail, hasDefault: true, accounts: [{ dn: 'front-desk', authId: '', hasPassword: true }], ranges: [] };

  await expect(runRegisterCheck({ profile: wildcard, pbx, locale: 'en' })).rejects.toThrow(/numeric DN/);
  expect(engine.run).not.toHaveBeenCalled();
  expect(useDeskSession.getState().run).toBeUndefined();
});

it('rejects without starting when the PBX cannot register a pool', async () => {
  const dual = normalizePbxInstance({ ...pbx, registrationPolicy: 'dual', secondaryId: 'pbx-2' }, 0);

  await expect(runRegisterCheck({ profile: detail, pbx: dual, locale: 'en' })).rejects.toThrow('Select a single registrar.');
  await expect(runRegisterCheck({ profile: detail, pbx: { ...pbx, host: ' ' }, locale: 'ko' })).rejects.toThrow(
    '단일 등록 PBX를 선택하세요.',
  );
  expect(engine.run).not.toHaveBeenCalled();
  expect(useDeskSession.getState().run).toBeUndefined();
});

it('refuses to start while another run is in flight and leaves that run alone', async () => {
  const other = { runId: 'other', name: 'Load', scenarioId: 'desk-other', groups: [], registrationOnly: false };
  useDeskSession.setState({ run: other });
  await expect(runRegisterCheck({ profile: detail, pbx, locale: 'en' })).rejects.toThrow('Another run is active.');
  expect(useDeskSession.getState().run).toBe(other);

  useDeskSession.setState({ run: undefined });
  useExecutionStore.setState({ status: 'running' });
  await expect(runRegisterCheck({ profile: detail, pbx, locale: 'ko' })).rejects.toThrow('다른 시험이 실행 중입니다.');
  expect(useDeskSession.getState().run).toBeUndefined();
  expect(engine.run).not.toHaveBeenCalled();
  expect(engine.stop).not.toHaveBeenCalled();
});

it('starts over a desk result that already finished', async () => {
  useDeskSession.setState({
    run: { runId: 'old', name: 'Load', scenarioId: 'desk-old', groups: [], registrationOnly: false, outcome: stopped },
  });

  await runRegisterCheck({ profile: detail, pbx, locale: 'en' });
  expect(engine.run).toHaveBeenCalledTimes(1);
  expect(useDeskSession.getState().run).toBeUndefined();
});

it('splits a block that is larger than one pool can hold', async () => {
  const wide = {
    ...detail,
    accounts: [],
    ranges: [
      { startDn: '00000', endDn: '09999', hasPassword: true },
      { startDn: '10000', endDn: '10004', hasPassword: true },
    ],
  };

  await runRegisterCheck({ profile: wide, pbx, locale: 'en' });
  const { flow } = await started();
  expect(poolsOf(flow).map(({ data }) => [data.startDn, data.endDn])).toEqual([
    ['00000', '09999'],
    ['10000', '10004'],
  ]);
});

it('lets every DN block go on until the third failure, below the five that common intrusion blockers ban at', async () => {
  await runRegisterCheck({ profile: detail, pbx, locale: 'en' });
  const { flow } = await started();
  expect(REGISTER_FAILURE_LIMIT).toBe(3);
  expect(poolsOf(flow).map(({ data }) => data.registerFailureLimit)).toEqual([3, 3]);
});
