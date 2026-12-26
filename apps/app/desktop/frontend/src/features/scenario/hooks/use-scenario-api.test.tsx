import { forwardRef, type ReactNode } from 'react';
import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProfileChip } from '@/features/register-profiles/components/profile-chip';
import type { RegisterProfile } from '@/features/register-profiles/types';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { getTranslations } from '@/lib/i18n/messages';
import queryClient from '@/lib/query-client';
import { useScenarioApi } from './use-scenario-api';

const backend = vi.hoisted(() => ({ load: vi.fn(), list: vi.fn(), selection: vi.fn() }));

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding', () => ({
  LoadScenario: backend.load,
}));

vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: backend.list,
  GetRegisterSelection: backend.selection,
}));

vi.mock('@tanstack/react-router', () => ({
  Link: forwardRef<HTMLAnchorElement, { to: string; children: ReactNode }>(function Link({ to, children, ...props }, ref) {
    return <a ref={ref} href={to} {...props}>{children}</a>;
  }),
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: 'en', messages: getTranslations('en') }),
}));

const lab: RegisterProfile = {
  id: 'lab', revision: 'lab-r1', name: 'Lab A', hasDefault: true, defaultAuthId: '', dnCount: 0,
};
const moved: RegisterProfile = {
  id: 'moved', revision: 'moved-r1', name: 'Moved account', hasDefault: false, defaultAuthId: '', dnCount: 1,
};
const stored = { id: 'scenario-1', project_id: '', name: 'Extension call', flow_data: '{"nodes":[],"edges":[]}' };

beforeEach(() => {
  backend.load.mockReset().mockResolvedValue(stored);
  backend.list.mockReset().mockResolvedValue([lab]);
  backend.selection.mockReset().mockResolvedValue({ defaultProfileId: '', pins: {} });
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
});

afterEach(() => vi.restoreAllMocks());

it('shows the profile the backend pinned while loading the scenario on a chip that was already on screen', async () => {
  backend.load.mockImplementation(async () => {
    backend.list.mockResolvedValue([lab, moved]);
    backend.selection.mockResolvedValue({ defaultProfileId: '', pins: { 'scenario-1': 'moved' } });
    return stored;
  });
  render(<ProfileChip scenarioId="scenario-1" enabled />);
  await screen.findByRole('button', { name: 'REGISTER · Lab A' });
  const { result } = renderHook(() => useScenarioApi());

  await act(async () => {
    await result.current.loadScenario('scenario-1');
  });

  expect(await screen.findByRole('button', { name: 'REGISTER · Moved account' })).toBeVisible();
});

it('returns the scenario without waiting for the profile store to answer', async () => {
  render(<ProfileChip scenarioId="scenario-1" enabled />);
  await screen.findByRole('button', { name: 'REGISTER · Lab A' });
  backend.list.mockReturnValue(Promise.withResolvers<unknown>().promise);
  backend.selection.mockReturnValue(Promise.withResolvers<unknown>().promise);
  const { result } = renderHook(() => useScenarioApi());

  await expect(result.current.loadScenario('scenario-1')).resolves.toBe(stored);

  expect(backend.list).toHaveBeenCalledTimes(2);
  expect(backend.selection).toHaveBeenCalledTimes(2);
});

it('does not touch the profile views when the scenario could not be loaded', async () => {
  backend.load.mockRejectedValue(new Error('database is locked'));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  render(<ProfileChip scenarioId="scenario-1" enabled />);
  await screen.findByRole('button', { name: 'REGISTER · Lab A' });
  const { result } = renderHook(() => useScenarioApi());

  await expect(result.current.loadScenario('scenario-1')).rejects.toThrow('database is locked');

  expect(backend.list).toHaveBeenCalledTimes(1);
  expect(backend.selection).toHaveBeenCalledTimes(1);
});
