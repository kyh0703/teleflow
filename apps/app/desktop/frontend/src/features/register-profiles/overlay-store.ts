import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import { workspaceStorageKey } from '@/features/workspaces/storage';
import type { RegisterProfile } from './types';

export type RegisterOverlay = {
  readonly defaultProfileId?: string;
  readonly pins: Readonly<Record<string, string>>;
};

export type AppliedRegisterProfile = {
  profile?: RegisterProfile;
  source: 'pin' | 'default' | 'only' | 'none';
};

const overlaySchema = z.object({
  defaultProfileId: z.string().optional(),
  pins: z.record(z.string(), z.string()),
});

const storageName = 'teleflow:register-overlay';
const emptyOverlay: RegisterOverlay = { pins: {} };
const listeners = new Set<() => void>();
let snapshot: { raw: string | null; overlay: RegisterOverlay } = { raw: null, overlay: emptyOverlay };

function decode(raw: string): RegisterOverlay {
  try {
    return overlaySchema.parse(JSON.parse(raw));
  } catch {
    return emptyOverlay;
  }
}

export function getRegisterOverlay(): RegisterOverlay {
  const key = workspaceStorageKey(storageName);
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    raw = null;
  }
  if (raw !== snapshot.raw) snapshot = { raw, overlay: raw === null ? emptyOverlay : decode(raw) };
  return snapshot.overlay;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function useRegisterOverlay(): RegisterOverlay {
  return useSyncExternalStore(subscribe, getRegisterOverlay);
}

function save(defaultProfileId: string | undefined, pins: RegisterOverlay['pins']) {
  const raw = JSON.stringify(defaultProfileId ? { defaultProfileId, pins } : { pins });
  if (raw === JSON.stringify(getRegisterOverlay())) return;
  localStorage.setItem(workspaceStorageKey(storageName), raw);
  for (const listener of listeners) listener();
}

export function setDefaultRegisterProfile(id: string | null) {
  save(id ?? undefined, getRegisterOverlay().pins);
}

export function pinRegisterProfile(scenarioId: string, profileId: string | null) {
  const { defaultProfileId, pins } = getRegisterOverlay();
  const next = { ...pins };
  if (profileId) next[scenarioId] = profileId;
  else delete next[scenarioId];
  save(defaultProfileId, next);
}

export function forgetRegisterProfile(profileId: string) {
  const { defaultProfileId, pins } = getRegisterOverlay();
  save(
    defaultProfileId === profileId ? undefined : defaultProfileId,
    Object.fromEntries(Object.entries(pins).filter(([, pinned]) => pinned !== profileId)),
  );
}

export function forgetRegisterScenario(scenarioId: string) {
  pinRegisterProfile(scenarioId, null);
}

export function appliedRegisterProfile(
  profiles: readonly RegisterProfile[],
  scenarioId?: string,
  overlay: RegisterOverlay = getRegisterOverlay(),
): AppliedRegisterProfile {
  const pinnedId = scenarioId === undefined ? undefined : overlay.pins[scenarioId];
  const pinned = pinnedId ? profiles.find((profile) => profile.id === pinnedId) : undefined;
  if (pinned) return { profile: pinned, source: 'pin' };
  const preferred = overlay.defaultProfileId
    ? profiles.find((profile) => profile.id === overlay.defaultProfileId)
    : undefined;
  if (preferred) return { profile: preferred, source: 'default' };
  return profiles.length === 1 ? { profile: profiles[0], source: 'only' } : { source: 'none' };
}
