import { useRegisterProfile, useRegisterProfiles } from '@/features/register-profiles/api';
import { coverDns, coverRange } from '@/features/register-profiles/coverage';
import { appliedRegisterProfile, useRegisterOverlay } from '@/features/register-profiles/overlay-store';
import type { RegisterProfile, RegisterProfileDetail } from '@/features/register-profiles/types';
import { groupDns, groupSize, type DnRange } from './group-input';

type ProfileAccounts = Pick<RegisterProfileDetail, 'hasDefault' | 'accounts' | 'ranges'>;

export type AppliedProfile =
  | { status: 'pending' }
  | { status: 'none' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; profile: RegisterProfile; detail: RegisterProfileDetail };

const MAX_NAMED_DNS = 20;

export function useAppliedProfile(scenarioId?: string): AppliedProfile {
  const profiles = useRegisterProfiles();
  const overlay = useRegisterOverlay();
  const profile = profiles.data && appliedRegisterProfile(profiles.data, scenarioId, overlay).profile;
  const detail = useRegisterProfile(profile?.id);
  if (!profiles.data) return profiles.isError ? { status: 'error', error: profiles.error } : { status: 'pending' };
  if (!profile) return { status: 'none' };
  if (!detail.data) return detail.isError ? { status: 'error', error: detail.error } : { status: 'pending' };
  return { status: 'ready', profile, detail: detail.data };
}

export function useRegisterAuthDefault() {
  const { data } = useRegisterProfiles();
  return data && data.length > 0;
}

export function coverGroups(detail: ProfileAccounts, groups: readonly DnRange[]) {
  const unmatched: string[] = [];
  let total = 0;
  let matched = 0;
  for (const group of groups) {
    let cover = coverRange(detail, group.startDn, group.endDn);
    if (!cover.total && groupSize(group)) {
      const dns = groupDns(group);
      cover = { total: dns.length, ...coverDns(detail, dns) };
    }
    total += cover.total;
    matched += cover.matched;
    for (const dn of cover.unmatched) {
      if (unmatched.length === MAX_NAMED_DNS) break;
      unmatched.push(dn);
    }
  }
  return { total, matched, unmatched };
}
