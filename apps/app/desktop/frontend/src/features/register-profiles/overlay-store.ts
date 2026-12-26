import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { z } from 'zod';
import { workspaceQuery } from '@/features/workspaces/initialize';
import queryClient, { runTransientMutation } from '@/lib/query-client';
import {
  GetRegisterSelection,
  PinRegisterProfile,
  SetRegisterDefault,
} from '../../../bindings/teleflow/apps/app/desktop/app';
import { activeWorkspaceId, registerProfileKeys } from './api';
import type { RegisterProfile } from './types';

export type RegisterOverlay = {
  readonly defaultProfileId?: string;
  readonly pins: Readonly<Record<string, string>>;
};

export const DESK_SCENARIO_ID = 'desk';

const selectionSchema = z.object({
  defaultProfileId: z.string(),
  pins: z.record(z.string(), z.string()),
});

async function loadOverlay(workspaceId: string): Promise<RegisterOverlay> {
  const { defaultProfileId, pins } = selectionSchema.parse(await GetRegisterSelection(workspaceId));
  return defaultProfileId ? { defaultProfileId, pins } : { pins };
}

async function change(
  name: 'default' | 'pin',
  store: (workspaceId: string) => Promise<void>,
  apply: (overlay: RegisterOverlay) => RegisterOverlay,
): Promise<void> {
  const workspaceId = await activeWorkspaceId();
  await runTransientMutation(['register-profiles', workspaceId, name], () => store(workspaceId));
  const queryKey = registerProfileKeys.overlay(workspaceId);
  await queryClient.cancelQueries({ queryKey });
  const overlay = queryClient.getQueryData<RegisterOverlay>(queryKey);
  if (overlay) queryClient.setQueryData<RegisterOverlay>(queryKey, apply(overlay));
  else await queryClient.invalidateQueries({ queryKey });
}

export async function fetchRegisterOverlay(): Promise<RegisterOverlay> {
  const workspaceId = await activeWorkspaceId();
  const overlay = await loadOverlay(workspaceId);
  queryClient.setQueryData(registerProfileKeys.overlay(workspaceId), overlay);
  return overlay;
}

export function useRegisterOverlay(): UseQueryResult<RegisterOverlay, Error> {
  const workspaceId = useQuery(workspaceQuery, queryClient).data?.activeId ?? '';
  return useQuery(
    {
      queryKey: registerProfileKeys.overlay(workspaceId),
      queryFn: () => loadOverlay(workspaceId),
      enabled: Boolean(workspaceId),
    },
    queryClient,
  );
}

export function setDefaultRegisterProfile(id: string): Promise<void> {
  return change(
    'default',
    (workspaceId) => SetRegisterDefault(workspaceId, id),
    ({ pins }) => ({ defaultProfileId: id, pins }),
  );
}

export function pinRegisterProfile(scenarioId: string, profileId: string): Promise<void> {
  return change(
    'pin',
    (workspaceId) => PinRegisterProfile(workspaceId, scenarioId, profileId),
    (overlay) => ({ ...overlay, pins: { ...overlay.pins, [scenarioId]: profileId } }),
  );
}

export function appliedRegisterProfile(
  profiles: readonly RegisterProfile[],
  scenarioId: string,
  overlay: RegisterOverlay,
): RegisterProfile | undefined {
  return (
    profiles.find(({ id }) => id === overlay.pins[scenarioId]) ??
    profiles.find(({ id }) => id === overlay.defaultProfileId) ??
    (profiles.length === 1 ? profiles[0] : undefined)
  );
}
