import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appliedRegisterProfile,
  forgetRegisterProfile,
  forgetRegisterScenario,
  getRegisterOverlay,
  pinRegisterProfile,
  setDefaultRegisterProfile,
  useRegisterOverlay,
} from './overlay-store';
import type { RegisterProfile } from './types';

const storageKey = 'teleflow:register-overlay';
const otherWorkspace = '5fb3e5d6-e9b1-422d-816e-f8f028339acf';
const stored = new Map<string, string>();

function profile(id: string): RegisterProfile {
  return { id, revision: `${id}-r1`, name: id, interval: 0, hasDefault: false, defaultAuthId: '', dnCount: 1 };
}

function savedOverlay(key = storageKey) {
  const raw = stored.get(key);
  return raw === undefined ? undefined : JSON.parse(raw);
}

const lab = profile('lab');
const uat = profile('uat');

beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('appliedRegisterProfile', () => {
  it('prefers the profile pinned to the scenario over the workspace default', () => {
    const overlay = { defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } };
    expect(appliedRegisterProfile([lab, uat], 'scenario-1', overlay)).toEqual({ profile: uat, source: 'pin' });
    expect(appliedRegisterProfile([lab, uat], 'scenario-2', overlay)).toEqual({ profile: lab, source: 'default' });
    expect(appliedRegisterProfile([lab, uat], undefined, overlay)).toEqual({ profile: lab, source: 'default' });
  });

  it('reports the default as the source even when it is the only profile', () => {
    expect(appliedRegisterProfile([lab], 'scenario-1', { defaultProfileId: 'lab', pins: {} })).toEqual({
      profile: lab,
      source: 'default',
    });
  });

  it('uses the only profile when nothing is pinned or set as default', () => {
    expect(appliedRegisterProfile([lab], 'scenario-1', { pins: {} })).toEqual({ profile: lab, source: 'only' });
  });

  it('applies nothing when several profiles exist and none is chosen', () => {
    expect(appliedRegisterProfile([lab, uat], 'scenario-1', { pins: {} })).toEqual({ source: 'none' });
    expect(appliedRegisterProfile([], 'scenario-1', { pins: {} })).toEqual({ source: 'none' });
  });

  it('ignores a pin or default that points at a missing profile', () => {
    const danglingPin = { defaultProfileId: 'uat', pins: { 'scenario-1': 'deleted' } };
    expect(appliedRegisterProfile([lab, uat], 'scenario-1', danglingPin)).toEqual({ profile: uat, source: 'default' });
    const danglingBoth = { defaultProfileId: 'deleted-too', pins: { 'scenario-1': 'deleted' } };
    expect(appliedRegisterProfile([lab], 'scenario-1', danglingBoth)).toEqual({ profile: lab, source: 'only' });
    expect(appliedRegisterProfile([lab, uat], 'scenario-1', danglingBoth)).toEqual({ source: 'none' });
  });

  it('reads the stored overlay when none is passed', () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    expect(appliedRegisterProfile([lab, uat], 'scenario-1')).toEqual({ profile: uat, source: 'pin' });
    expect(appliedRegisterProfile([lab, uat], 'scenario-2')).toEqual({ profile: lab, source: 'default' });
  });
});

describe('register overlay storage', () => {
  it('starts empty', () => {
    expect(getRegisterOverlay()).toEqual({ pins: {} });
  });

  it('persists the default and pins as profile IDs only', () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    pinRegisterProfile('scenario-2', 'lab');
    expect(savedOverlay()).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat', 'scenario-2': 'lab' } });
    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat', 'scenario-2': 'lab' } });
  });

  it('unpins a scenario and clears the default with null', () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    pinRegisterProfile('scenario-2', 'lab');
    pinRegisterProfile('scenario-1', null);
    setDefaultRegisterProfile(null);
    expect(getRegisterOverlay()).toEqual({ pins: { 'scenario-2': 'lab' } });
    expect(savedOverlay()).toEqual({ pins: { 'scenario-2': 'lab' } });
  });

  it('forgets a deleted scenario without touching other pins', () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    pinRegisterProfile('scenario-2', 'lab');
    forgetRegisterScenario('scenario-1');
    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-2': 'lab' } });
  });

  it('forgets a deleted profile as the default and in every pin that points at it', () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'lab');
    pinRegisterProfile('scenario-2', 'uat');
    pinRegisterProfile('scenario-3', 'lab');
    forgetRegisterProfile('lab');
    expect(getRegisterOverlay()).toEqual({ pins: { 'scenario-2': 'uat' } });
    forgetRegisterProfile('uat');
    expect(getRegisterOverlay()).toEqual({ pins: {} });
  });

  it('keeps the default when another profile is forgotten', () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    forgetRegisterProfile('uat');
    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'lab', pins: {} });
  });

  it.each([
    ['{not json'],
    ['[]'],
    ['null'],
    ['{"defaultProfileId":"lab"}'],
    ['{"pins":["lab"]}'],
    ['{"pins":{"scenario-1":7}}'],
    ['{"defaultProfileId":7,"pins":{}}'],
  ])('treats the malformed value %s as empty and recovers on the next change', (raw) => {
    stored.set(storageKey, raw);
    expect(getRegisterOverlay()).toEqual({ pins: {} });
    expect(appliedRegisterProfile([lab, uat], 'scenario-1')).toEqual({ source: 'none' });
    pinRegisterProfile('scenario-1', 'uat');
    expect(savedOverlay()).toEqual({ pins: { 'scenario-1': 'uat' } });
  });

  it('does not write to storage when nothing changes', () => {
    forgetRegisterProfile('lab');
    forgetRegisterScenario('scenario-1');
    setDefaultRegisterProfile(null);
    pinRegisterProfile('scenario-1', null);
    expect(stored.size).toBe(0);
  });

  it('reads as empty when storage is unavailable and still reports a change it cannot save', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    expect(getRegisterOverlay()).toEqual({ pins: {} });
    expect(appliedRegisterProfile([lab], 'scenario-1')).toEqual({ profile: lab, source: 'only' });
    expect(() => forgetRegisterProfile('lab')).not.toThrow();
    expect(() => pinRegisterProfile('scenario-1', 'lab')).toThrow('denied');
  });

  it('keeps each workspace overlay under its own key', async () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');

    vi.resetModules();
    const { initializeWorkspaceStorage } = await import('@/features/workspaces/storage');
    initializeWorkspaceStorage(otherWorkspace);
    const other = await import('./overlay-store');

    expect(other.getRegisterOverlay()).toEqual({ pins: {} });
    other.pinRegisterProfile('scenario-1', 'customer');
    other.setDefaultRegisterProfile('customer');
    other.forgetRegisterProfile('lab');
    other.forgetRegisterProfile('uat');

    expect(savedOverlay(`teleflow:workspace:${otherWorkspace}:${storageKey}`)).toEqual({
      defaultProfileId: 'customer',
      pins: { 'scenario-1': 'customer' },
    });
    expect(savedOverlay()).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    expect([...stored.keys()].sort()).toEqual([storageKey, `teleflow:workspace:${otherWorkspace}:${storageKey}`]);
  });
});

describe('useRegisterOverlay', () => {
  it('re-renders with the new overlay after each change', () => {
    const { result } = renderHook(() => useRegisterOverlay());
    expect(result.current).toEqual({ pins: {} });

    act(() => pinRegisterProfile('scenario-1', 'uat'));
    expect(result.current).toEqual({ pins: { 'scenario-1': 'uat' } });

    act(() => setDefaultRegisterProfile('lab'));
    expect(result.current).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });

    act(() => forgetRegisterProfile('uat'));
    expect(result.current).toEqual({ defaultProfileId: 'lab', pins: {} });
  });

  it('keeps the same snapshot between renders while nothing changes', () => {
    pinRegisterProfile('scenario-1', 'uat');
    const { result, rerender } = renderHook(() => useRegisterOverlay());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
    expect(first).toEqual({ pins: { 'scenario-1': 'uat' } });
  });

  it('follows a change written by another window of the same workspace', () => {
    const { result } = renderHook(() => useRegisterOverlay());
    act(() => {
      stored.set(storageKey, JSON.stringify({ defaultProfileId: 'uat', pins: {} }));
      window.dispatchEvent(new StorageEvent('storage', { key: storageKey }));
    });
    expect(result.current).toEqual({ defaultProfileId: 'uat', pins: {} });
  });
});
