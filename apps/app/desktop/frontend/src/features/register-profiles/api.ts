import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { formatMessage } from '@/lib/i18n/messages';
import queryClient, { runTransientMutation } from '@/lib/query-client';
import {
  DeleteRegisterProfile,
  GetRegisterProfile,
  ListRegisterProfiles,
  SaveRegisterProfile,
} from '../../../bindings/teleflow/apps/app/desktop/app';
import type {
  RegisterProfile,
  RegisterProfileDetail,
  RegisterProfileErrorKey,
  RegisterProfileInput,
} from './types';

const profileSchema = z.object({
  id: z.string().min(1),
  revision: z.string().min(1),
  name: z.string(),
  hasDefault: z.boolean(),
  defaultAuthId: z.string(),
  dnCount: z.number().int().min(0),
}) satisfies z.ZodType<RegisterProfile>;

const profileListSchema = z.array(profileSchema);

const profileDetailSchema = profileSchema.extend({
  defaultHasPassword: z.boolean(),
  accounts: z.array(z.object({ dn: z.string(), authId: z.string(), hasPassword: z.boolean() })),
  ranges: z.array(z.object({ startDn: z.string(), endDn: z.string(), hasPassword: z.boolean() })),
}) satisfies z.ZodType<RegisterProfileDetail>;

const errorKeys: Record<string, RegisterProfileErrorKey> = {
  required: 'required',
  unmatched: 'unmatched',
  changed: 'changed',
  unavailable: 'unavailable',
  invalid: 'invalid',
  conflict: 'conflict',
  migration_required: 'migrationRequired',
  timeout: 'timeout',
};
const errorCode = new RegExp(`register_profile_(${Object.keys(errorKeys).join('|')})`);
const unmatchedPrefix = 'register_profile_unmatched: ';

export const registerProfileKeys = {
  list: (workspaceId: string) => ['register-profiles', workspaceId, 'list'] as const,
  detail: (workspaceId: string, id: string) => ['register-profiles', workspaceId, 'detail', id] as const,
  overlay: (workspaceId: string) => ['register-profiles', workspaceId, 'overlay'] as const,
};

async function loadProfiles(workspaceId: string): Promise<RegisterProfile[]> {
  return profileListSchema.parse(await ListRegisterProfiles(workspaceId));
}

async function loadProfile(workspaceId: string, id: string): Promise<RegisterProfileDetail> {
  return profileDetailSchema.parse(await GetRegisterProfile(workspaceId, id));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function activeWorkspaceId(): Promise<string> {
  return (await queryClient.query(workspaceQuery)).activeId;
}

export async function fetchRegisterProfiles(): Promise<RegisterProfile[]> {
  const workspaceId = await activeWorkspaceId();
  const profiles = await loadProfiles(workspaceId);
  queryClient.setQueryData(registerProfileKeys.list(workspaceId), profiles);
  return profiles;
}

export async function fetchRegisterProfile(id: string): Promise<RegisterProfileDetail> {
  const workspaceId = await activeWorkspaceId();
  const profile = await loadProfile(workspaceId, id);
  queryClient.setQueryData(registerProfileKeys.detail(workspaceId, id), profile);
  return profile;
}

export async function saveRegisterProfile(input: RegisterProfileInput): Promise<RegisterProfile> {
  const workspaceId = await activeWorkspaceId();
  const saved = profileSchema.parse(
    await runTransientMutation(['register-profiles', workspaceId, 'save'], () =>
      SaveRegisterProfile(workspaceId, input),
    ),
  );
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: registerProfileKeys.list(workspaceId) }),
    queryClient.invalidateQueries({ queryKey: registerProfileKeys.detail(workspaceId, saved.id) }),
  ]);
  return saved;
}

export async function deleteRegisterProfile({ id, revision }: Pick<RegisterProfile, 'id' | 'revision'>): Promise<void> {
  const workspaceId = await activeWorkspaceId();
  await runTransientMutation(['register-profiles', workspaceId, 'delete'], () =>
    DeleteRegisterProfile(workspaceId, id, revision),
  );
  queryClient.removeQueries({ queryKey: registerProfileKeys.detail(workspaceId, id) });
  await refreshRegisterProfiles();
}

export function refreshRegisterProfiles(): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: ['register-profiles'],
    predicate: ({ queryKey }) => queryKey[2] === 'list' || queryKey[2] === 'overlay',
  });
}

export function useRegisterProfiles() {
  const workspaceId = useQuery(workspaceQuery, queryClient).data?.activeId ?? '';
  return useQuery(
    {
      queryKey: registerProfileKeys.list(workspaceId),
      queryFn: () => loadProfiles(workspaceId),
      enabled: Boolean(workspaceId),
    },
    queryClient,
  );
}

export function useRegisterProfile(id: string | undefined) {
  const workspaceId = useQuery(workspaceQuery, queryClient).data?.activeId ?? '';
  return useQuery(
    {
      queryKey: registerProfileKeys.detail(workspaceId, id ?? ''),
      queryFn: () => loadProfile(workspaceId, id ?? ''),
      enabled: Boolean(workspaceId && id),
    },
    queryClient,
  );
}

export function registerProfileErrorKey(error: unknown): RegisterProfileErrorKey | null {
  const code = errorCode.exec(errorText(error))?.[1];
  return code ? errorKeys[code] : null;
}

export function unmatchedDns(error: unknown): string {
  const text = errorText(error);
  const start = text.indexOf(unmatchedPrefix);
  return start < 0 ? '' : text.slice(start + unmatchedPrefix.length).trim();
}

export function formatRegisterProfileError(error: unknown, copy: Record<RegisterProfileErrorKey, string>): string {
  const key = registerProfileErrorKey(error);
  if (!key) return errorText(error);
  return key === 'unmatched' ? formatMessage(copy.unmatched, { dns: unmatchedDns(error) }) : copy[key];
}
