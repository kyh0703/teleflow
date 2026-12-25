import { forwardRef, type ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { getTranslations } from '@/lib/i18n/messages';
import queryClient from '@/lib/query-client';
import { getRegisterOverlay, pinRegisterProfile, setDefaultRegisterProfile } from '../overlay-store';
import type { RegisterProfile } from '../types';
import { ProfileChip } from './profile-chip';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  locale: 'en' as 'en' | 'ko',
}));

vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: mocks.list,
}));

vi.mock('@tanstack/react-router', () => ({
  Link: forwardRef<HTMLAnchorElement, { to: string; children: ReactNode }>(function Link({ to, children, ...props }, ref) {
    return <a ref={ref} href={to} {...props}>{children}</a>;
  }),
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: mocks.locale, messages: getTranslations(mocks.locale) }),
}));

const copy = getTranslations('en').registerProfiles.chip;
const stored = new Map<string, string>();

const lab: RegisterProfile = {
  id: 'lab',
  revision: 'lab-r1',
  name: 'Lab A',
  interval: 0,
  hasDefault: true,
  defaultAuthId: '',
  dnCount: 102,
};
const uat: RegisterProfile = {
  id: 'uat',
  revision: 'uat-r1',
  name: 'Customer UAT',
  interval: 120,
  hasDefault: false,
  defaultAuthId: '',
  dnCount: 2,
};

function openMenu(chip: HTMLElement) {
  fireEvent.keyDown(chip, { key: 'Enter' });
  return within(screen.getByRole('menu'));
}

beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  mocks.locale = 'en';
  mocks.list.mockReset().mockResolvedValue([lab, uat]);
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
});

afterEach(() => vi.unstubAllGlobals());

describe('ProfileChip label', () => {
  it('names the profile pinned to the scenario and marks it as pinned in words', async () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    render(<ProfileChip scenarioId="scenario-1" className="ml-2" />);

    const chip = await screen.findByRole('button', { name: 'REGISTER · Customer UAT Pinned' });
    expect(within(chip).getByText(copy.pinned)).toBeVisible();
    expect(chip).toHaveClass('ml-2');
  });

  it('names the workspace default for a scenario without a pin and shows no pinned mark', async () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    render(<ProfileChip scenarioId="scenario-2" />);

    const chip = await screen.findByRole('button', { name: 'REGISTER · Lab A' });
    expect(within(chip).queryByText(copy.pinned)).not.toBeInTheDocument();
  });

  it('names the only profile when nothing is pinned or set as default', async () => {
    mocks.list.mockResolvedValue([uat]);
    render(<ProfileChip scenarioId="scenario-1" />);

    expect(await screen.findByRole('button', { name: 'REGISTER · Customer UAT' })).toBeVisible();
  });

  it('says that no profile applies when several exist and none is chosen', async () => {
    render(<ProfileChip scenarioId="scenario-1" />);

    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith('workspace-a'));
    expect(await screen.findByRole('button', { name: 'REGISTER · None' })).toBeVisible();
  });

  it('says so in Korean', async () => {
    mocks.locale = 'ko';
    pinRegisterProfile('scenario-1', 'uat');
    const { unmount } = render(<ProfileChip scenarioId="scenario-1" />);
    expect(await screen.findByRole('button', { name: 'REGISTER · Customer UAT 고정' })).toBeVisible();
    unmount();

    render(<ProfileChip scenarioId="scenario-2" />);
    expect(await screen.findByRole('button', { name: 'REGISTER · 미지정' })).toBeVisible();
  });

  it('shows the workspace default without a scenario and ignores scenario pins', async () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    render(<ProfileChip />);

    expect(await screen.findByRole('button', { name: 'REGISTER · Lab A' })).toBeVisible();
  });

  it('follows a default that changes elsewhere while it is on screen', async () => {
    setDefaultRegisterProfile('lab');
    render(<ProfileChip scenarioId="scenario-1" />);
    await screen.findByRole('button', { name: 'REGISTER · Lab A' });

    act(() => setDefaultRegisterProfile('uat'));

    expect(screen.getByRole('button', { name: 'REGISTER · Customer UAT' })).toBeVisible();
  });

  it('applies no profile while the profile store is unavailable and still links to the profile page', async () => {
    mocks.list.mockRejectedValue(new Error('register_profile_unavailable'));
    setDefaultRegisterProfile('lab');
    render(<ProfileChip scenarioId="scenario-1" />);
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · None' }));
    expect(menu.queryAllByRole('menuitemradio')).toEqual([]);
    expect(menu.getByRole('menuitem', { name: copy.manage })).toHaveAttribute('href', '/settings/register');
  });
});

describe('ProfileChip menu', () => {
  it('lists every profile and checks the one that applies', async () => {
    setDefaultRegisterProfile('lab');
    render(<ProfileChip scenarioId="scenario-1" />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Lab A' }));

    expect(menu.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual(['Lab A', 'Customer UAT']);
    expect(menu.getByRole('menuitemradio', { name: 'Lab A', checked: true })).toBeVisible();
    expect(menu.getByRole('menuitemradio', { name: 'Customer UAT', checked: false })).toBeVisible();
    expect(menu.getByRole('menuitem', { name: copy.manage })).toHaveAttribute('href', '/settings/register');
  });

  it('pins the chosen profile to the scenario without changing the default or other scenarios', async () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-2', 'lab');
    render(<ProfileChip scenarioId="scenario-1" />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Lab A' }));
    fireEvent.click(menu.getByRole('menuitemradio', { name: 'Customer UAT' }));

    expect(getRegisterOverlay()).toEqual({
      defaultProfileId: 'lab',
      pins: { 'scenario-2': 'lab', 'scenario-1': 'uat' },
    });
    expect(await screen.findByRole('button', { name: 'REGISTER · Customer UAT Pinned' })).toBeVisible();
  });

  it('pins the default profile itself when it is chosen for a scenario with the keyboard', async () => {
    setDefaultRegisterProfile('lab');
    render(<ProfileChip scenarioId="scenario-1" />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Lab A' }));
    fireEvent.keyDown(menu.getByRole('menuitemradio', { name: 'Lab A' }), { key: 'Enter' });

    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-1': 'lab' } });
    expect(await screen.findByRole('button', { name: 'REGISTER · Lab A Pinned' })).toBeVisible();
  });

  it('offers to follow the default only for a pinned scenario and unpins it', async () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'uat');
    pinRegisterProfile('scenario-2', 'uat');
    render(<ProfileChip scenarioId="scenario-1" />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Customer UAT Pinned' }));
    fireEvent.click(menu.getByRole('menuitem', { name: copy.followDefault }));

    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'lab', pins: { 'scenario-2': 'uat' } });
    const chip = await screen.findByRole('button', { name: 'REGISTER · Lab A' });
    expect(openMenu(chip).queryByRole('menuitem', { name: copy.followDefault })).not.toBeInTheDocument();
  });

  it('sets the workspace default without a scenario and never offers to follow the default', async () => {
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'lab');
    render(<ProfileChip />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Lab A' }));
    expect(menu.queryByRole('menuitem', { name: copy.followDefault })).not.toBeInTheDocument();
    fireEvent.click(menu.getByRole('menuitemradio', { name: 'Customer UAT' }));

    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'uat', pins: { 'scenario-1': 'lab' } });
    expect(await screen.findByRole('button', { name: 'REGISTER · Customer UAT' })).toBeVisible();
  });
});
