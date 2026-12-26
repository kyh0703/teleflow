import { forwardRef, type ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { getTranslations } from '@/lib/i18n/messages';
import queryClient from '@/lib/query-client';
import { setDefaultRegisterProfile } from '../overlay-store';
import type { RegisterProfile } from '../types';
import { ProfileChip } from './profile-chip';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  selection: vi.fn(),
  setDefault: vi.fn(),
  pin: vi.fn(),
  toastError: vi.fn(),
  locale: 'en' as 'en' | 'ko',
}));

vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: mocks.list,
  GetRegisterSelection: mocks.selection,
  SetRegisterDefault: mocks.setDefault,
  PinRegisterProfile: mocks.pin,
}));

vi.mock('@tanstack/react-router', () => ({
  Link: forwardRef<HTMLAnchorElement, { to: string; children: ReactNode }>(function Link({ to, children, ...props }, ref) {
    return <a ref={ref} href={to} {...props}>{children}</a>;
  }),
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: mocks.locale, messages: getTranslations(mocks.locale) }),
}));

vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }));

const copy = getTranslations('en').registerProfiles;
const listKey = ['register-profiles', 'workspace-a', 'list'];
const overlayKey = ['register-profiles', 'workspace-a', 'overlay'];

const lab: RegisterProfile = {
  id: 'lab',
  revision: 'lab-r1',
  name: 'Lab A',
  hasDefault: true,
  defaultAuthId: '',
  dnCount: 102,
};
const uat: RegisterProfile = {
  id: 'uat',
  revision: 'uat-r1',
  name: 'Customer UAT',
  hasDefault: false,
  defaultAuthId: '',
  dnCount: 2,
};

function openMenu(chip: HTMLElement) {
  fireEvent.keyDown(chip, { key: 'Enter' });
  return within(screen.getByRole('menu'));
}

beforeEach(() => {
  mocks.locale = 'en';
  mocks.list.mockReset().mockResolvedValue([lab, uat]);
  mocks.selection.mockReset().mockResolvedValue({ defaultProfileId: '', pins: {} });
  mocks.setDefault.mockReset().mockResolvedValue(undefined);
  mocks.pin.mockReset().mockResolvedValue(undefined);
  mocks.toastError.mockReset();
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
});

describe('ProfileChip label', () => {
  it('names the profile chosen for the scenario', async () => {
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    render(<ProfileChip scenarioId="scenario-1" enabled className="ml-2" />);

    expect(await screen.findByRole('button', { name: 'REGISTER · Customer UAT' })).toHaveClass('ml-2');
    expect(mocks.selection).toHaveBeenCalledWith('workspace-a');
  });

  it('names the workspace default for a scenario without its own choice', async () => {
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    render(<ProfileChip scenarioId="scenario-2" enabled />);

    expect(await screen.findByRole('button', { name: 'REGISTER · Lab A' })).toBeVisible();
  });

  it('names the only profile when nothing is chosen or set as default', async () => {
    mocks.list.mockResolvedValue([uat]);
    render(<ProfileChip scenarioId="scenario-1" enabled />);

    expect(await screen.findByRole('button', { name: 'REGISTER · Customer UAT' })).toBeVisible();
  });

  it('asks for a choice when several profiles exist and none applies', async () => {
    render(<ProfileChip scenarioId="scenario-1" enabled />);

    expect(await screen.findByRole('button', { name: 'REGISTER · Choose a profile' })).toBeVisible();
  });

  it('says that the run does not authenticate without waiting for the profiles', () => {
    mocks.list.mockReturnValue(new Promise(() => {}));
    render(<ProfileChip scenarioId="scenario-1" enabled={false} onEnabledChange={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'REGISTER · No auth' })).toBeEnabled();
  });

  it('says so in Korean', async () => {
    mocks.locale = 'ko';
    const { rerender } = render(<ProfileChip scenarioId="scenario-1" enabled={false} />);
    expect(screen.getByRole('button', { name: 'REGISTER · 인증 안 함' })).toBeVisible();

    rerender(<ProfileChip scenarioId="scenario-1" enabled />);
    expect(await screen.findByRole('button', { name: 'REGISTER · 프로파일 선택' })).toBeVisible();
  });

  it('follows a default that changes elsewhere while it is on screen', async () => {
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });
    render(<ProfileChip scenarioId="scenario-1" enabled />);
    await screen.findByRole('button', { name: 'REGISTER · Lab A' });

    await act(() => setDefaultRegisterProfile('uat'));

    expect(await screen.findByRole('button', { name: 'REGISTER · Customer UAT' })).toBeVisible();
  });
});

describe('ProfileChip while the selection is not known', () => {
  it.each([
    ['the selection', mocks.selection, { defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } }],
    ['the profile list', mocks.list, [lab, uat]],
  ])('names no profile and cannot be opened until %s has loaded', async (_name, slow, answer) => {
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    const pending = Promise.withResolvers<unknown>();
    slow.mockReturnValue(pending.promise);
    render(<ProfileChip scenarioId="scenario-1" enabled />);
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());
    await waitFor(() => expect(mocks.selection).toHaveBeenCalled());

    const loading = screen.getByRole('button', { name: 'REGISTER · …' });
    expect(loading).toBeDisabled();
    expect(loading).toHaveAttribute('aria-busy', 'true');

    await act(async () => pending.resolve(answer));

    const chip = await screen.findByRole('button', { name: 'REGISTER · Customer UAT' });
    expect(chip).toBeEnabled();
    expect(chip).toHaveAttribute('aria-busy', 'false');
  });

  it('replaces a cached selection with the profile the backend chose while the scenario was loading', async () => {
    const moved: RegisterProfile = { ...uat, id: 'moved', revision: 'moved-r1', name: 'Moved account' };
    queryClient.setQueryData(listKey, [lab]);
    queryClient.setQueryData(overlayKey, { pins: {} });
    mocks.list.mockResolvedValue([lab, moved]);
    mocks.selection.mockResolvedValue({ defaultProfileId: '', pins: { 'scenario-1': 'moved' } });

    render(<ProfileChip scenarioId="scenario-1" enabled />);

    expect(await screen.findByRole('button', { name: 'REGISTER · Moved account' })).toBeVisible();
    expect(queryClient.getQueryData(listKey)).toEqual([lab, moved]);
    expect(queryClient.getQueryData(overlayKey)).toEqual({ pins: { 'scenario-1': 'moved' } });
  });

  it.each([
    ['the profile list', mocks.list],
    ['the selection', mocks.selection],
  ])('says that it could not load when %s fails, explains why and loads again on request', async (_name, broken) => {
    broken.mockRejectedValueOnce(new Error('register_profile_unavailable: keyring account details'));
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });
    render(<ProfileChip scenarioId="scenario-1" enabled />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Not loaded' }));
    expect(menu.getByText(copy.errors.unavailable)).toBeVisible();
    expect(screen.getByRole('menu')).not.toHaveTextContent('keyring');
    expect(menu.queryAllByRole('menuitemradio')).toEqual([]);
    expect(menu.getByRole('menuitem', { name: copy.chip.manage })).toHaveAttribute('href', '/settings/register');

    fireEvent.click(menu.getByRole('menuitem', { name: copy.page.retry }));

    expect(await screen.findByRole('button', { name: 'REGISTER · Lab A' })).toBeVisible();
  });
});

describe('ProfileChip menu', () => {
  it('lists the ways to run and checks the one that applies', async () => {
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });
    const { rerender } = render(<ProfileChip scenarioId="scenario-1" enabled onEnabledChange={vi.fn()} />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Lab A' }));
    expect(menu.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual(['No auth', 'Lab A', 'Customer UAT']);
    expect(menu.getByRole('menuitemradio', { checked: true })).toHaveTextContent('Lab A');
    expect(menu.getByRole('menuitem', { name: copy.chip.manage })).toHaveAttribute('href', '/settings/register');

    rerender(<ProfileChip scenarioId="scenario-1" enabled={false} onEnabledChange={vi.fn()} />);
    expect(menu.getByRole('menuitemradio', { checked: true })).toHaveTextContent('No auth');
  });

  it('remembers the chosen profile for this scenario only and turns authentication on', async () => {
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-2': 'lab' } });
    const onEnabledChange = vi.fn();
    render(<ProfileChip scenarioId="scenario-1" enabled={false} onEnabledChange={onEnabledChange} />);
    await waitFor(() => expect(queryClient.getQueryData(overlayKey)).toBeDefined());
    await waitFor(() => expect(queryClient.getQueryData(listKey)).toBeDefined());

    const menu = openMenu(screen.getByRole('button', { name: 'REGISTER · No auth' }));
    fireEvent.click(await menu.findByRole('menuitemradio', { name: 'Customer UAT' }));

    await waitFor(() => expect(onEnabledChange.mock.calls).toEqual([[true]]));
    expect(mocks.pin.mock.calls).toEqual([['workspace-a', 'scenario-1', 'uat']]);
    expect(mocks.setDefault).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(overlayKey)).toEqual({
      defaultProfileId: 'lab',
      pins: { 'scenario-2': 'lab', 'scenario-1': 'uat' },
    });
  });

  it('confirms authentication again when the profile that already applies is picked', async () => {
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });
    const onEnabledChange = vi.fn();
    render(<ProfileChip scenarioId="scenario-1" enabled onEnabledChange={onEnabledChange} />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Lab A' }));
    fireEvent.keyDown(menu.getByRole('menuitemradio', { name: 'Lab A' }), { key: 'Enter' });

    await waitFor(() => expect(onEnabledChange.mock.calls).toEqual([[true]]));
    expect(mocks.pin.mock.calls).toEqual([['workspace-a', 'scenario-1', 'lab']]);
  });

  it('turns authentication off and leaves the remembered profile alone', async () => {
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat' } });
    const onEnabledChange = vi.fn();
    render(<ProfileChip scenarioId="scenario-1" enabled onEnabledChange={onEnabledChange} />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Customer UAT' }));
    fireEvent.click(menu.getByRole('menuitemradio', { name: 'No auth' }));

    expect(onEnabledChange.mock.calls).toEqual([[false]]);
    expect(mocks.pin).not.toHaveBeenCalled();
  });

  it('offers only profiles where authentication cannot be switched', async () => {
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });
    render(<ProfileChip scenarioId="scenario-1" enabled />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Lab A' }));
    fireEvent.click(menu.getByRole('menuitemradio', { name: 'Customer UAT' }));

    expect(await screen.findByRole('button', { name: 'REGISTER · Customer UAT' })).toBeVisible();
    expect(openMenu(screen.getByRole('button')).getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual([
      'Lab A',
      'Customer UAT',
    ]);
  });

  it('tells the user when the choice could not be stored and changes nothing', async () => {
    mocks.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: {} });
    mocks.pin.mockRejectedValue(new Error('set selection: register_profile_changed'));
    const onEnabledChange = vi.fn();
    render(<ProfileChip scenarioId="scenario-1" enabled onEnabledChange={onEnabledChange} />);

    const menu = openMenu(await screen.findByRole('button', { name: 'REGISTER · Lab A' }));
    fireEvent.click(menu.getByRole('menuitemradio', { name: 'Customer UAT' }));

    await waitFor(() => expect(mocks.toastError.mock.calls).toEqual([[copy.errors.changed]]));
    expect(onEnabledChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'REGISTER · Lab A' })).toBeVisible();
  });
});
