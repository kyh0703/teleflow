import { beforeEach, describe, expect, it, vi } from 'vitest';
import queryClient from '@/lib/query-client';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { registerProfileKeys } from './api';
import { registerApprovalFor, sha256Hex } from './approval';
import type { RegisterProfile } from './types';

const backend = vi.hoisted(() => ({ list: vi.fn(), selection: vi.fn() }));

vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: backend.list,
  GetRegisterSelection: backend.selection,
}));

const flowSha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

function profile(id: string, revision: string): RegisterProfile {
  return { id, revision, name: id, hasDefault: true, defaultAuthId: '', dnCount: 0 };
}

beforeEach(() => {
  backend.list.mockReset();
  backend.selection.mockReset().mockResolvedValue({ defaultProfileId: '', pins: {} });
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
});

describe('sha256Hex', () => {
  it.each([
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['{"nodes":[],"label":"내선 0200"}', '9884ef1bc69c271eb60b4a1cc38df41f5d770c02d51a3eaca127bb684101fe28'],
  ])('hashes the UTF-8 bytes of %j as lowercase hex', async (text, digest) => {
    await expect(sha256Hex(text)).resolves.toBe(digest);
  });
});

describe('registerApprovalFor', () => {
  it('approves the only profile with the revision the backend reports now', async () => {
    queryClient.setQueryData(registerProfileKeys.list('workspace-a'), [profile('lab', 'lab-r1')]);
    backend.list.mockResolvedValue([profile('lab', 'lab-r2')]);

    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256 })).resolves.toEqual({
      workspaceId: 'workspace-a',
      flowSha256,
      profileId: 'lab',
      revision: 'lab-r2',
    });
  });

  it('follows the scenario pin first and the workspace default second', async () => {
    backend.list.mockResolvedValue([profile('lab', 'lab-r1'), profile('uat', 'uat-r4')]);
    backend.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });

    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256 })).resolves.toMatchObject({
      profileId: 'uat',
      revision: 'uat-r4',
    });
    await expect(registerApprovalFor({ scenarioId: 'scenario-2', flowSha256 })).resolves.toMatchObject({
      profileId: 'lab',
      revision: 'lab-r1',
    });
  });

  it('applies the selection the backend holds now, not the one a view loaded earlier', async () => {
    backend.list.mockResolvedValue([profile('lab', 'lab-r1'), profile('uat', 'uat-r4')]);
    queryClient.setQueryData(['register-profiles', 'workspace-a', 'overlay'], { pins: { 'scenario-1': 'lab' } });
    backend.selection.mockResolvedValueOnce({ defaultProfileId: '', pins: { 'scenario-1': 'uat' } });

    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256 })).resolves.toMatchObject({
      profileId: 'uat',
      revision: 'uat-r4',
    });

    backend.selection.mockResolvedValueOnce({ defaultProfileId: 'lab', pins: {} });

    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256 })).resolves.toMatchObject({
      profileId: 'lab',
      revision: 'lab-r1',
    });
  });

  it.each([['register_profile_unavailable'], ['wails: call cancelled']])(
    'rejects with %s when the selection cannot be read instead of running without a profile',
    async (message) => {
      backend.list.mockResolvedValue([profile('lab', 'lab-r1'), profile('uat', 'uat-r4')]);
      backend.selection.mockRejectedValue(new Error(message));

      await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256 })).rejects.toThrow(message);
    },
  );

  it('returns no approval when no profile is determined', async () => {
    backend.list.mockResolvedValue([profile('lab', 'lab-r1'), profile('uat', 'uat-r1')]);
    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256 })).resolves.toBeNull();
  });

  it('returns no approval without throwing when there are no profiles', async () => {
    backend.list.mockResolvedValue([]);
    backend.selection.mockRejectedValue(new Error('register_profile_unavailable'));
    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256 })).resolves.toBeNull();
    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256: '' })).resolves.toBeNull();
    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256, profileId: 'lab' })).resolves.toBeNull();
  });

  it('uses the explicit profile instead of the pin and the default', async () => {
    backend.list.mockResolvedValue([profile('lab', 'lab-r1'), profile('uat', 'uat-r4'), profile('poc', 'poc-r9')]);
    backend.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });

    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256, profileId: 'poc' })).resolves.toEqual({
      workspaceId: 'workspace-a',
      flowSha256,
      profileId: 'poc',
      revision: 'poc-r9',
    });
  });

  it('approves an explicit profile without needing the selection', async () => {
    backend.list.mockResolvedValue([profile('lab', 'lab-r1'), profile('poc', 'poc-r9')]);
    backend.selection.mockRejectedValue(new Error('register_profile_unavailable'));

    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256, profileId: 'poc' })).resolves.toMatchObject({
      profileId: 'poc',
      revision: 'poc-r9',
    });
  });

  it('rejects an explicit profile that no longer exists', async () => {
    backend.list.mockResolvedValue([profile('lab', 'lab-r1')]);
    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256, profileId: 'deleted' })).rejects.toThrow(
      'register_profile_changed',
    );
  });

  it('rejects an empty flow digest when a profile applies', async () => {
    backend.list.mockResolvedValue([profile('lab', 'lab-r1')]);
    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256: '' })).rejects.toThrow(
      'register_profile_invalid',
    );
  });

  it('returns no approval when the profile store is unavailable so other scenarios still run', async () => {
    backend.list.mockRejectedValue(new Error('register_profile_unavailable'));
    await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256 })).resolves.toBeNull();
  });

  it.each([['register_profile_changed'], ['wails: call cancelled']])(
    'passes on the profile list failure %s',
    async (message) => {
      backend.list.mockRejectedValue(new Error(message));
      await expect(registerApprovalFor({ scenarioId: 'scenario-1', flowSha256 })).rejects.toThrow(message);
    },
  );
});
