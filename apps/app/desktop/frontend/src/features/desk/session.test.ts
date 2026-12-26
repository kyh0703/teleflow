import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import type { RegisterProfile } from '@/features/register-profiles/types';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { formatMessage, getTranslations } from '@/lib/i18n/messages';
import queryClient from '@/lib/query-client';
import { Result } from '../../../bindings/teleflow/internal/app/execution/sipcheck/models';
import { Outcome } from '../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { launch, useDeskSession, type RunSpec } from './session';

const engine = vi.hoisted(() => ({ run: vi.fn() }));
const vault = vi.hoisted(() => ({ list: vi.fn(), selection: vi.fn(), setDefault: vi.fn(), pin: vi.fn() }));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  RunDeskTest: engine.run,
}));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: vault.list,
  GetRegisterSelection: vault.selection,
  SetRegisterDefault: vault.setDefault,
  PinRegisterProfile: vault.pin,
}));
vi.mock('@/features/execution/hooks/use-test-schedule', () => ({
  executeTestRun: (_source: string, _scenarioId: string, run: () => Promise<unknown>) => run(),
}));

const flowJson =
  '{"nodes":[{"id":"caller","type":"phonePool","position":{"x":0,"y":0},"data":{"startDn":"4000","endDn":"4001","registerAuth":true}}],"edges":[]}';
const flowSha256 = 'f5141e10a3056d3504c6a67e0e596b31afeb57c557dda4a3c3e7a0e58d483d62';
const spec: RunSpec = {
  name: 'Load',
  checks: ['REGISTER=200'],
  registerScenarioId: 'desk',
  flow: {
    nodes: [
      {
        id: 'caller',
        type: 'phonePool',
        position: { x: 0, y: 0 },
        data: { startDn: '4000', endDn: '4001', registerAuth: true },
      },
    ],
    edges: [],
  },
};
const finished = new Outcome({ logRunId: 'archive', result: new Result({ execution: 'completed', passed: true }) });

function profile(id: string, revision: string): RegisterProfile {
  return { id, revision, name: id, hasDefault: true, defaultAuthId: '', dnCount: 0 };
}

beforeEach(() => {
  engine.run.mockReset().mockResolvedValue(finished);
  vault.list.mockReset().mockResolvedValue([profile('lab', 'lab-r1'), profile('uat', 'uat-r2'), profile('poc', 'poc-r3')]);
  vault.selection.mockReset().mockResolvedValue({ defaultProfileId: '', pins: {} });
  vault.setDefault.mockReset();
  vault.pin.mockReset();
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
  useDeskSession.setState({ run: undefined, error: undefined });
  useExecutionStore.setState(useExecutionStore.getInitialState(), true);
});

describe('launch', () => {
  it('approves the workspace default profile for the exact flow string it sends', async () => {
    vault.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });
    await launch(spec, 'en');

    expect(engine.run).toHaveBeenCalledTimes(1);
    const [name, flow, checks, runId, approval] = engine.run.mock.calls[0];
    expect([name, flow, checks]).toEqual(['Load', flowJson, ['REGISTER=200']]);
    expect(approval).toEqual({ workspaceId: 'workspace-a', flowSha256, profileId: 'lab', revision: 'lab-r1' });
    expect(useDeskSession.getState().run).toMatchObject({ runId, scenarioId: `desk-${runId}`, outcome: finished });
  });

  it('follows the profile pinned to the saved scenario the desk runs', async () => {
    vault.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    await launch({ ...spec, registerScenarioId: 'scenario-1' }, 'en');

    expect(engine.run.mock.calls[0][4]).toEqual({
      workspaceId: 'workspace-a', flowSha256, profileId: 'uat', revision: 'uat-r2',
    });
  });

  it('uses an explicitly requested profile over the pin and the default and stores neither', async () => {
    vault.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    await launch({ ...spec, registerScenarioId: 'scenario-1', registerProfileId: 'poc' }, 'en');

    expect(engine.run.mock.calls[0][4]).toEqual({
      workspaceId: 'workspace-a', flowSha256, profileId: 'poc', revision: 'poc-r3',
    });
    expect(vault.setDefault).not.toHaveBeenCalled();
    expect(vault.pin).not.toHaveBeenCalled();
  });

  it('starts without an approval when no profile is determined and leaves the verdict to the engine', async () => {
    await launch(spec, 'en');
    expect(engine.run.mock.calls[0][4]).toBeNull();
  });

  it('retries once under the same run with the revision the profile has now', async () => {
    vault.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });
    vault.list
      .mockResolvedValueOnce([profile('lab', 'lab-r1')])
      .mockResolvedValueOnce([profile('lab', 'lab-r2')]);
    engine.run.mockRejectedValueOnce(new Error('register_profile_changed')).mockResolvedValueOnce(finished);
    await launch(spec, 'en');

    expect(engine.run.mock.calls.map((call) => call[4].revision)).toEqual(['lab-r1', 'lab-r2']);
    expect(engine.run.mock.calls[1][3]).toBe(engine.run.mock.calls[0][3]);
    expect(engine.run.mock.calls[1][1]).toBe(flowJson);
    expect(useDeskSession.getState().run).toMatchObject({ outcome: finished });
    expect(useDeskSession.getState().run?.startError).toBeUndefined();
  });

  it('stops after the one retry and tells in the user language that the profile changed', async () => {
    vault.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });
    engine.run.mockRejectedValue(new Error('register_profile_changed'));
    await launch(spec, 'ko');

    expect(engine.run).toHaveBeenCalledTimes(2);
    expect(useDeskSession.getState().run?.startError).toBe(getTranslations('ko').registerProfiles.errors.changed);
    expect(useDeskSession.getState().run?.outcome).toBeUndefined();
  });

  it('does not retry other profile errors and names the DNs without an account', async () => {
    vault.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });
    engine.run.mockRejectedValue(new Error('register_profile_unmatched: 0201, 0202 (+3)'));
    await launch(spec, 'en');

    expect(engine.run).toHaveBeenCalledTimes(1);
    expect(useDeskSession.getState().run?.startError).toBe(
      formatMessage(getTranslations('en').registerProfiles.errors.unmatched, { dns: '0201, 0202 (+3)' }),
    );
  });

  it('refuses to start while a desk run is in flight or another scenario is running', async () => {
    const flying = { runId: 'flying', name: 'Load', scenarioId: 'desk-flying', groups: [], registrationOnly: false };
    useDeskSession.setState({ run: flying });
    await expect(launch(spec, 'en')).rejects.toThrow('Another run is active.');
    expect(useDeskSession.getState().run).toBe(flying);

    useDeskSession.setState({ run: undefined });
    useExecutionStore.setState({ status: 'running' });
    await expect(launch(spec, 'ko')).rejects.toThrow('다른 시험이 실행 중입니다.');
    expect(engine.run).not.toHaveBeenCalled();
  });

  it.each([{ outcome: finished }, { startError: 'instance caller register failed: 403' }])(
    'starts over a desk result that already ended',
    async (ended) => {
      useDeskSession.setState({
        run: { runId: 'old', name: 'Load', scenarioId: 'desk-old', groups: [], registrationOnly: false, ...ended },
      });
      await launch(spec, 'en');

      expect(engine.run).toHaveBeenCalledTimes(1);
      expect(useDeskSession.getState().run).toMatchObject({ runId: engine.run.mock.calls[0][3], outcome: finished });
      expect(useDeskSession.getState().run?.startError).toBeUndefined();
    },
  );

  it('keeps secrets out of an engine error that is not about profiles', async () => {
    engine.run.mockRejectedValue(new Error('instance caller register failed: 403 password=hunter2'));
    await launch(spec, 'en');

    const { startError } = useDeskSession.getState().run ?? {};
    expect(startError).toContain('instance caller register failed: 403');
    expect(startError).not.toContain('hunter2');
  });
});
