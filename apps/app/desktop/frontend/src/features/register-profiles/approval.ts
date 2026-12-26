import { activeWorkspaceId, fetchRegisterProfiles, registerProfileErrorKey } from './api';
import { appliedRegisterProfile, fetchRegisterOverlay } from './overlay-store';
import type { RegisterApproval } from './types';

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function registerApprovalFor(args: {
  scenarioId: string;
  flowSha256: string;
  profileId?: string;
}): Promise<RegisterApproval | null> {
  const profiles = await fetchRegisterProfiles().catch((error: unknown) => {
    if (registerProfileErrorKey(error) === 'unavailable') return [];
    throw error;
  });
  if (profiles.length === 0) return null;
  const profile = args.profileId
    ? profiles.find(({ id }) => id === args.profileId)
    : appliedRegisterProfile(profiles, args.scenarioId, await fetchRegisterOverlay());
  if (!profile) {
    if (args.profileId) throw new Error('register_profile_changed');
    return null;
  }
  if (!args.flowSha256) throw new Error('register_profile_invalid');
  return {
    workspaceId: await activeWorkspaceId(),
    flowSha256: args.flowSha256,
    profileId: profile.id,
    revision: profile.revision,
  };
}
