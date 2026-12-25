import { forwardRef, type ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type * as WailsRuntime from '@wailsio/runtime';
import { OverlayProvider } from 'overlay-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import type * as AppSettings from '@/features/settings/store/app-settings-store';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { formatMessage, getTranslations } from '@/lib/i18n/messages';
import queryClient from '@/lib/query-client';
import { chooseOption } from '@/test/choose-option';
import { getRegisterOverlay, pinRegisterProfile, setDefaultRegisterProfile } from '../overlay-store';
import type { RegisterProfile, RegisterProfileDetail, RegisterProfileInput } from '../types';
import { RegisterProfilesPage } from './register-profiles-page';

const backend = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  scenarios: vi.fn(),
  preflight: vi.fn(),
  environment: vi.fn(),
  runRegisterCheck: vi.fn(),
  startScenario: vi.fn(),
  toastSuccess: vi.fn(),
}));
const settings = vi.hoisted(() => ({ pbxInstances: [] as PbxInstanceSettings[] }));

vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: backend.list,
  GetRegisterProfile: backend.get,
  SaveRegisterProfile: backend.save,
  DeleteRegisterProfile: backend.remove,
}));

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  PreflightDesk: backend.preflight,
}));

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding', () => ({
  ListScenarios: backend.scenarios,
}));

vi.mock('@/features/settings/store/app-settings-store', async (importOriginal) => ({
  ...(await importOriginal<typeof AppSettings>()),
  usePbxInstances: () => settings.pbxInstances,
}));

vi.mock('@/features/desk/register-check', () => ({ runRegisterCheck: backend.runRegisterCheck }));

vi.mock('@/features/execution/hooks/use-engine-api', () => ({
  useEngineApi: () => ({ startScenario: backend.startScenario }),
}));

vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof WailsRuntime>()),
  System: { Environment: backend.environment },
}));

vi.mock('@tanstack/react-router', () => ({
  Link: forwardRef<HTMLAnchorElement, { to: string; params?: Record<string, string>; search?: unknown; children: ReactNode }>(
    function Link({ to, params, search: _search, children, ...props }, ref) {
      return (
        <a ref={ref} href={to.replace(/\$(\w+)/g, (_match, key: string) => params?.[key] ?? '')} {...props}>
          {children}
        </a>
      );
    },
  ),
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: 'en', messages: getTranslations('en') }),
}));

vi.mock('sonner', () => ({ toast: { success: backend.toastSuccess, error: vi.fn() } }));

const copy = getTranslations('en').registerProfiles;
const secret = 'synthetic-Pa55-word';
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
const labDetail: RegisterProfileDetail = {
  ...lab,
  accounts: [{ dn: '0200', authId: 'alice' }, { dn: '0201', authId: '' }],
  ranges: [{ startDn: '1000', endDn: '1099' }],
};
const uatDetail: RegisterProfileDetail = {
  id: 'uat',
  revision: 'uat-r1',
  name: 'Customer UAT',
  interval: 120,
  hasDefault: false,
  defaultAuthId: '',
  dnCount: 1,
  accounts: [{ dn: '0300', authId: 'carol' }],
  ranges: [],
};
const sharedDetail: RegisterProfileDetail = {
  id: 'shared',
  revision: 'shared-r1',
  name: 'Shared',
  interval: 0,
  hasDefault: true,
  defaultAuthId: 'trunk',
  dnCount: 0,
  accounts: [],
  ranges: [],
};
const mainPbx: PbxInstanceSettings = {
  id: 'pbx-main',
  name: 'Main PBX',
  host: '10.0.0.5',
  port: '5060',
  transport: 'UDP',
  registerInterval: '300',
};
const backupPbx: PbxInstanceSettings = { ...mainPbx, id: 'pbx-backup', name: 'Backup PBX', host: '10.0.0.6' };

let server: RegisterProfileDetail[] = [];
let created = 0;

function renderPage() {
  return render(
    <OverlayProvider>
      <RegisterProfilesPage />
    </OverlayProvider>,
  );
}

function listed(name: string) {
  return within(screen.getByRole('list', { name: copy.page.title })).getByRole('button', { name: new RegExp(`^${name}`) });
}

function cell(field: 'dn' | 'authId' | 'password', row: number) {
  return screen.getByLabelText(formatMessage(copy.page.rowField, { field: copy.page[field], row }));
}

function type(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

function importCsv(text: string) {
  fireEvent.change(screen.getByLabelText(copy.page.importCsv), {
    target: { files: [new File([text], 'accounts.csv', { type: 'text/csv' })] },
  });
}

async function startDraft(name: string) {
  await waitFor(() => expect(screen.getByRole('button', { name: copy.page.add })).toBeEnabled());
  press(copy.page.add);
  type(screen.getByLabelText(copy.page.name), name);
}

function savedInput(call = 0): RegisterProfileInput {
  return backend.save.mock.calls[call][1];
}

beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  server = [];
  created = 0;
  for (const mock of Object.values(backend)) mock.mockReset();
  backend.list.mockImplementation(async () => server);
  backend.get.mockImplementation(async (_workspace: string, id: string) => {
    const found = server.find((profile) => profile.id === id);
    if (!found) throw new Error('register_profile_changed');
    return found;
  });
  backend.save.mockImplementation(async (_workspace: string, input: RegisterProfileInput) => {
    const current = server.find((profile) => profile.id === input.id);
    const next: RegisterProfileDetail = {
      id: current?.id ?? `created-${++created}`,
      revision: `${current?.revision ?? 'created'}+`,
      name: input.name,
      interval: input.interval,
      hasDefault: input.default !== null,
      defaultAuthId: input.default?.authId ?? '',
      dnCount: input.accounts.length,
      accounts: input.accounts.map(({ dn, authId }) => ({ dn, authId })),
      ranges: input.ranges.map(({ startDn, endDn }) => ({ startDn, endDn })),
    };
    server = current ? server.map((profile) => (profile === current ? next : profile)) : [...server, next];
    return next;
  });
  backend.remove.mockImplementation(async (_workspace: string, id: string) => {
    server = server.filter((profile) => profile.id !== id);
  });
  backend.scenarios.mockResolvedValue([
    { id: 'scenario-1', project_id: '', name: 'Extension call', created_at: '', updated_at: '' },
    { id: 'scenario-2', project_id: '', name: 'Queue call', created_at: '', updated_at: '' },
  ]);
  backend.preflight.mockResolvedValue({ access: 'allowed', limitFD: 1024, availableFD: 900 });
  backend.environment.mockResolvedValue({ PlatformInfo: { mode: 'desktop' } });
  backend.runRegisterCheck.mockResolvedValue(undefined);
  backend.startScenario.mockResolvedValue(undefined);
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
  settings.pbxInstances = [mainPbx, backupPbx];
  useExecutionStore.setState({ status: 'idle', registrations: {} });
});

afterEach(() => vi.unstubAllGlobals());

describe('profile list', () => {
  it('tells a loading list from an empty one', async () => {
    const pending = Promise.withResolvers<RegisterProfileDetail[]>();
    backend.list.mockReturnValueOnce(pending.promise);
    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent(copy.page.loading);
    expect(screen.queryByText(copy.page.empty)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.page.add })).toBeDisabled();

    await act(async () => pending.resolve([]));

    expect(await screen.findByText(copy.page.empty)).toBeVisible();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.page.add })).toBeEnabled();
  });

  it('says in safe words that the profile store is unavailable and loads again on request', async () => {
    backend.list.mockRejectedValueOnce(new Error('register_profile_unavailable: keyring account details'));
    renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(copy.errors.unavailable);
    expect(alert).not.toHaveTextContent('keyring');
    expect(screen.queryByText(copy.page.empty)).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.page.add })).toBeDisabled();

    fireEvent.click(within(alert).getByRole('button', { name: copy.page.retry }));

    expect(await screen.findByText(copy.page.empty)).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.page.add })).toBeEnabled();
  });

  it('lists each profile with what it covers and marks only the workspace default', async () => {
    server = [labDetail, uatDetail, sharedDetail];
    setDefaultRegisterProfile('uat');
    renderPage();
    await screen.findByDisplayValue('0300');

    expect(listed('Lab A')).toHaveTextContent('102 DNs + *');
    expect(listed('Customer UAT')).toHaveTextContent('1 DN');
    expect(listed('Shared')).toHaveTextContent('Shared *');
    expect(listed('Shared')).not.toHaveTextContent('DN');
    expect(within(listed('Customer UAT')).getByText(copy.page.isDefault)).toBeVisible();
    expect(within(listed('Lab A')).queryByText(copy.page.isDefault)).not.toBeInTheDocument();
    expect(within(listed('Shared')).queryByText(copy.page.isDefault)).not.toBeInTheDocument();
  });

  it('opens the workspace default first, or the first profile when there is no default', async () => {
    server = [labDetail, uatDetail];
    setDefaultRegisterProfile('uat');
    const first = renderPage();
    await screen.findByDisplayValue('0300');
    expect(listed('Customer UAT')).toHaveAttribute('aria-pressed', 'true');
    expect(listed('Lab A')).toHaveAttribute('aria-pressed', 'false');
    first.unmount();

    setDefaultRegisterProfile(null);
    renderPage();
    await screen.findByDisplayValue('0200');
    expect(listed('Lab A')).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the open profile and its edits when the workspace default changes elsewhere', async () => {
    server = [labDetail, uatDetail];
    renderPage();
    await screen.findByDisplayValue('0200');
    type(screen.getByLabelText(copy.page.name), 'Edited');

    act(() => setDefaultRegisterProfile('uat'));

    expect(within(listed('Customer UAT')).getByText(copy.page.isDefault)).toBeVisible();
    expect(listed('Lab A')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(copy.page.name)).toHaveValue('Edited');
  });

  it('says that the accounts are loading while a profile opens', async () => {
    server = [labDetail];
    const pending = Promise.withResolvers<RegisterProfileDetail>();
    backend.get.mockReturnValueOnce(pending.promise);
    renderPage();

    expect(await screen.findByText(copy.page.detailLoading)).toBeVisible();
    expect(screen.queryByRole('button', { name: copy.page.save })).not.toBeInTheDocument();

    await act(async () => pending.resolve(labDetail));

    expect(await screen.findByDisplayValue('0200')).toBe(cell('dn', 2));
    expect(screen.queryByText(copy.page.detailLoading)).not.toBeInTheDocument();
  });

  it('says that profiles are kept on the server in server mode', async () => {
    backend.environment.mockResolvedValue({ PlatformInfo: { mode: 'server' } });
    renderPage();
    expect(await screen.findByText(copy.page.serverNotice)).toBeVisible();
  });

  it('does not mention the server in the desktop app', async () => {
    renderPage();
    await screen.findByText(copy.page.empty);
    await waitFor(() => expect(backend.environment).toHaveBeenCalled());
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    const nextTick = Promise.withResolvers<void>();
    setTimeout(nextTick.resolve, 0);
    await act(() => nextTick.promise);
    expect(screen.queryByText(copy.page.serverNotice)).not.toBeInTheDocument();
  });
});

describe('creating a profile', () => {
  it('sends a single DN, a range and the default account exactly as typed', async () => {
    renderPage();
    await startDraft('  Lab A ');
    type(screen.getByLabelText(copy.page.interval), '120');
    type(cell('dn', 1), '0200');
    type(cell('authId', 1), ' alice ');
    type(cell('password', 1), ' pw 0200 ');
    press(copy.page.addAccount);
    expect(cell('dn', 2)).toHaveFocus();
    type(cell('dn', 2), '1000-1099');
    type(cell('password', 2), 'pw-range');
    press(copy.page.addAccount);
    type(cell('dn', 3), '*');
    type(cell('authId', 3), 'trunk');
    type(cell('password', 3), 'pw-any');

    expect(cell('authId', 1)).toBeEnabled();
    expect(cell('authId', 2)).toBeDisabled();
    expect(cell('authId', 3)).toBeEnabled();
    for (const row of [1, 2, 3]) {
      expect(cell('password', row)).toHaveAttribute('type', 'password');
      expect(cell('password', row)).toHaveAttribute('autocomplete', 'new-password');
    }

    press(copy.page.save);

    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(backend.save.mock.calls[0]).toEqual([
      'workspace-a',
      {
        id: '',
        revision: '',
        name: 'Lab A',
        interval: 120,
        default: { authId: 'trunk', password: 'pw-any' },
        accounts: [{ dn: '0200', authId: 'alice', password: ' pw 0200 ' }],
        ranges: [{ startDn: '1000', endDn: '1099', password: 'pw-range' }],
      },
    ]);
    await waitFor(() => expect(listed('Lab A')).toHaveAttribute('aria-pressed', 'true'));
    expect(await screen.findByDisplayValue('1000~1099')).toBe(cell('dn', 3));
    expect(backend.toastSuccess).toHaveBeenCalledWith(copy.page.saved);
  });

  it('leaves an empty expiry as 0 and ignores rows that were left blank', async () => {
    renderPage();
    await startDraft('Lab A');
    press(copy.page.addAccount);
    press(copy.page.addAccount);
    type(cell('dn', 2), '0200');
    type(cell('password', 2), 'pw');
    press(copy.page.save);

    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(savedInput()).toEqual({
      id: '',
      revision: '',
      name: 'Lab A',
      interval: 0,
      default: null,
      accounts: [{ dn: '0200', authId: '', password: 'pw' }],
      ranges: [],
    });
  });

  it('removes the row whose delete button is pressed', async () => {
    renderPage();
    await startDraft('Lab A');
    type(cell('dn', 1), '0200');
    type(cell('password', 1), 'pw-0200');
    press(copy.page.addAccount);
    type(cell('dn', 2), '0201');
    type(cell('password', 2), 'pw-0201');
    press(formatMessage(copy.page.removeAccount, { row: 1 }));

    expect(cell('dn', 1)).toHaveValue('0201');
    press(copy.page.save);

    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(savedInput().accounts).toEqual([{ dn: '0201', authId: '', password: 'pw-0201' }]);
  });

  it('makes the first profile of a workspace the default and leaves the default alone afterwards', async () => {
    renderPage();
    await startDraft('Lab A');
    type(cell('dn', 1), '*');
    type(cell('password', 1), 'pw-any');
    press(copy.page.save);

    await waitFor(() => expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'created-1', pins: {} }));
    await waitFor(() => expect(within(listed('Lab A')).getByText(copy.page.isDefault)).toBeVisible());

    await startDraft('Customer UAT');
    type(cell('dn', 1), '0300');
    type(cell('password', 1), 'pw-0300');
    press(copy.page.save);

    await waitFor(() => expect(listed('Customer UAT')).toHaveAttribute('aria-pressed', 'true'));
    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'created-1', pins: {} });
    expect(within(listed('Customer UAT')).queryByText(copy.page.isDefault)).not.toBeInTheDocument();
  });

  it('does not pick a default when profiles already exist without one', async () => {
    server = [labDetail, uatDetail];
    renderPage();
    await screen.findByDisplayValue('0200');
    await startDraft('Third');
    type(cell('dn', 1), '0400');
    type(cell('password', 1), 'pw-0400');
    press(copy.page.save);

    await waitFor(() => expect(listed('Third')).toHaveAttribute('aria-pressed', 'true'));
    expect(getRegisterOverlay()).toEqual({ pins: {} });
  });

  it('keeps typed passwords out of the query cache, mutation variables, local storage and the page', async () => {
    let inFlight: { mutations: string; queries: string } | undefined;
    const answer = backend.save.getMockImplementation();
    backend.save.mockImplementation(async (workspace: string, input: RegisterProfileInput) => {
      inFlight = {
        mutations: JSON.stringify(
          queryClient.getMutationCache().getAll().map(({ options, state }) => [options.mutationKey, state.variables ?? null]),
        ),
        queries: JSON.stringify(queryClient.getQueryCache().getAll().map((query) => [query.queryKey, query.state.data])),
      };
      return answer?.(workspace, input);
    });
    renderPage();
    await startDraft('Lab A');
    type(cell('dn', 1), '0200');
    type(cell('password', 1), `${secret}-1`);
    press(copy.page.addAccount);
    type(cell('dn', 2), '1000~1099');
    type(cell('password', 2), `${secret}-2`);
    press(copy.page.save);

    await waitFor(() => expect(listed('Lab A')).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(cell('password', 1)).toHaveAttribute('placeholder', copy.page.passwordSaved));
    expect(savedInput().accounts[0].password).toBe(`${secret}-1`);
    expect(inFlight?.mutations).toContain('register-profiles');
    expect(inFlight?.mutations).not.toContain(secret);
    expect(inFlight?.queries).not.toContain(secret);
    expect(JSON.stringify(queryClient.getQueryCache().getAll().map((query) => query.state.data))).not.toContain(secret);
    expect(JSON.stringify([...stored])).not.toContain(secret);
    expect(document.body.innerHTML).not.toContain(secret);
    expect(cell('password', 1)).toHaveValue('');
  });
});

describe('editing a profile', () => {
  it('keeps the saved passwords of untouched rows and replaces only the one that is typed', async () => {
    server = [labDetail];
    renderPage();
    await screen.findByDisplayValue('0200');

    expect([1, 2, 3, 4].map((row) => (cell('dn', row) as HTMLInputElement).value)).toEqual(['*', '0200', '0201', '1000~1099']);
    expect(screen.getByLabelText(copy.page.name)).toHaveValue('Lab A');
    expect(screen.getByLabelText(copy.page.interval)).toHaveValue('');
    for (const row of [1, 2, 3, 4]) {
      expect(cell('password', row)).toHaveValue('');
      expect(cell('password', row)).toHaveAttribute('placeholder', copy.page.passwordSaved);
    }
    expect(cell('authId', 4)).toBeDisabled();

    type(cell('authId', 2), 'alice2');
    type(cell('password', 3), 'new-pw');
    press(copy.page.save);

    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(backend.save.mock.calls[0]).toEqual([
      'workspace-a',
      {
        id: 'lab',
        revision: 'lab-r1',
        name: 'Lab A',
        interval: 0,
        default: { authId: '', password: '' },
        accounts: [
          { dn: '0200', authId: 'alice2', password: '' },
          { dn: '0201', authId: '', password: 'new-pw' },
        ],
        ranges: [{ startDn: '1000', endDn: '1099', password: '' }],
      },
    ]);
    await waitFor(() => expect(cell('password', 3)).toHaveValue(''));
    expect(cell('authId', 2)).toHaveValue('alice2');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the saved expiry and sends the next revision on a second save', async () => {
    server = [uatDetail];
    renderPage();
    await screen.findByDisplayValue('0300');
    expect(screen.getByLabelText(copy.page.interval)).toHaveValue('120');

    type(screen.getByLabelText(copy.page.interval), '');
    press(copy.page.save);
    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(savedInput()).toMatchObject({ id: 'uat', revision: 'uat-r1', interval: 0 });

    await waitFor(() => expect(screen.getByRole('button', { name: copy.page.save })).toBeEnabled());
    type(screen.getByLabelText(copy.page.name), 'Customer UAT 2');
    press(copy.page.save);
    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(2));
    expect(savedInput(1)).toMatchObject({ id: 'uat', revision: 'uat-r1+', name: 'Customer UAT 2' });
  });

  it('asks for a password once a saved row is pointed at another DN', async () => {
    server = [labDetail];
    renderPage();
    await screen.findByDisplayValue('0200');

    type(cell('dn', 2), '0210');
    expect(cell('password', 2)).not.toHaveAttribute('placeholder', copy.page.passwordSaved);
    press(copy.page.save);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      formatMessage(copy.page.rowIssue, { row: 2, issue: copy.page.rowIssues.password }),
    );
    expect(cell('password', 2)).toHaveAttribute('aria-invalid', 'true');
    expect(backend.save).not.toHaveBeenCalled();

    type(cell('dn', 2), '0200');
    expect(cell('password', 2)).toHaveAttribute('placeholder', copy.page.passwordSaved);
    press(copy.page.save);
    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
  });

  it('drops unsaved edits when another profile is selected', async () => {
    server = [labDetail, uatDetail];
    renderPage();
    await screen.findByDisplayValue('0200');
    type(screen.getByLabelText(copy.page.name), 'Edited');
    type(cell('password', 2), 'typed-pw');

    fireEvent.click(listed('Customer UAT'));
    await screen.findByDisplayValue('0300');
    fireEvent.click(listed('Lab A'));
    await screen.findByDisplayValue('0200');

    expect(screen.getByLabelText(copy.page.name)).toHaveValue('Lab A');
    expect(cell('password', 2)).toHaveValue('');
    expect(backend.save).not.toHaveBeenCalled();
  });

  it('drops an unsaved draft when a profile is selected', async () => {
    server = [labDetail];
    renderPage();
    await screen.findByDisplayValue('0200');
    await startDraft('Draft');
    expect(listed('Lab A')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(listed('Lab A'));
    await screen.findByDisplayValue('0200');
    press(copy.page.add);

    expect(screen.getByLabelText(copy.page.name)).toHaveValue('');
    expect(server).toEqual([labDetail]);
  });

  it('shows 200 account rows at a time and reveals the rest on request', async () => {
    const accounts = Array.from({ length: 250 }, (_, index) => ({ dn: String(5000 + index), authId: '' }));
    server = [{ ...lab, hasDefault: false, dnCount: 250, accounts, ranges: [] }];
    renderPage();
    await screen.findByDisplayValue('5000');

    const accountRows = () => document.querySelectorAll('tbody tr');
    expect(accountRows()).toHaveLength(200);
    expect(screen.getByText(formatMessage(copy.page.shownRows, { shown: 200, total: 250 }))).toBeInTheDocument();
    fireEvent.click(screen.getByText(formatMessage(copy.page.showMore, { count: 50 })));
    expect(accountRows()).toHaveLength(250);
    expect(cell('dn', 250)).toHaveValue('5249');
    expect(screen.queryByText(/rows shown$/)).not.toBeInTheDocument();
  });

  it('saves the rows that are not on screen', async () => {
    const accounts = Array.from({ length: 450 }, (_, index) => ({ dn: String(5000 + index), authId: '' }));
    server = [{ ...lab, hasDefault: false, dnCount: 450, accounts, ranges: [] }];
    renderPage();
    await screen.findByDisplayValue('5000');

    expect(screen.getByText(formatMessage(copy.page.showMore, { count: 200 }))).toBeInTheDocument();
    type(cell('authId', 1), 'first');
    press(copy.page.save);

    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(savedInput().accounts).toHaveLength(450);
    expect(savedInput().accounts[0]).toEqual({ dn: '5000', authId: 'first', password: '' });
    expect(savedInput().accounts[449]).toEqual({ dn: '5449', authId: '', password: '' });
  });
});

describe('checking the form', () => {
  it('does not save a DN cell that looks like a range but is not one and says which row', async () => {
    renderPage();
    await startDraft('Lab A');
    type(cell('dn', 1), '0200');
    type(cell('password', 1), 'pw');
    press(copy.page.addAccount);
    type(cell('dn', 2), '100~1099');
    type(cell('password', 2), 'pw');
    press(copy.page.save);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      formatMessage(copy.page.rowIssue, { row: 2, issue: copy.page.rowIssues.dn }),
    );
    expect(cell('dn', 2)).toHaveAttribute('aria-invalid', 'true');
    expect(cell('dn', 2)).toHaveAccessibleDescription(copy.page.rowIssues.dn);
    expect(cell('dn', 1)).toHaveAttribute('aria-invalid', 'false');
    expect(backend.save).not.toHaveBeenCalled();

    type(cell('dn', 2), '1000~1099');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    press(copy.page.save);

    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(savedInput().ranges).toEqual([{ startDn: '1000', endDn: '1099', password: 'pw' }]);
  });

  it('does not flag anything before the first attempt to save', async () => {
    renderPage();
    await startDraft('');
    type(cell('dn', 1), '100~1099');

    expect(cell('dn', 1)).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    ['a new row without a password', '0200', '', '', 'password', 'password'],
    ['an auth ID with a quote', '0200', 'al"ice', 'pw', 'authId', 'authId'],
    ['a row without a DN', '', 'alice', 'pw', 'dn', 'dn'],
  ] as const)('does not save %s', async (_name, dn, authId, password, field, issue) => {
    renderPage();
    await startDraft('Lab A');
    type(cell('dn', 1), dn);
    type(cell('authId', 1), authId);
    type(cell('password', 1), password);
    press(copy.page.save);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      formatMessage(copy.page.rowIssue, { row: 1, issue: copy.page.rowIssues[issue] }),
    );
    expect(cell(field, 1)).toHaveAttribute('aria-invalid', 'true');
    expect(cell(field, 1)).toHaveFocus();
    expect(backend.save).not.toHaveBeenCalled();
  });

  it('does not save a DN that is listed twice or that sits inside a range', async () => {
    server = [labDetail];
    renderPage();
    await screen.findByDisplayValue('0200');
    press(copy.page.addAccount);
    type(cell('dn', 5), '0201');
    type(cell('password', 5), 'pw');
    press(copy.page.addAccount);
    type(cell('dn', 6), '1050');
    type(cell('password', 6), 'pw');
    press(copy.page.save);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      formatMessage(copy.page.rowIssue, { row: 5, issue: copy.page.rowIssues.duplicate }),
    );
    expect(cell('dn', 5)).toHaveAccessibleDescription(copy.page.rowIssues.duplicate);
    expect(cell('dn', 6)).toHaveAccessibleDescription(copy.page.rowIssues.overlap);
    expect(backend.save).not.toHaveBeenCalled();
  });

  it('does not save a profile without a name', async () => {
    renderPage();
    await startDraft('   ');
    type(cell('dn', 1), '0200');
    type(cell('password', 1), 'pw');
    press(copy.page.save);

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.page.nameRequired);
    expect(screen.getByLabelText(copy.page.name)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(copy.page.name)).toHaveFocus();
    expect(backend.save).not.toHaveBeenCalled();
  });

  it.each([['0'], ['1.5'], ['-5'], ['4294967296'], ['abc']])('does not save the expiry %j', async (interval) => {
    renderPage();
    await startDraft('Lab A');
    type(screen.getByLabelText(copy.page.interval), interval);
    press(copy.page.save);

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.page.intervalInvalid);
    expect(screen.getByLabelText(copy.page.interval)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(copy.page.interval)).toHaveFocus();
    expect(backend.save).not.toHaveBeenCalled();
  });

  it.each([
    ['1', 1],
    [' 4294967295 ', 4294967295],
  ])('saves the expiry %j', async (interval, seconds) => {
    renderPage();
    await startDraft('Lab A');
    type(screen.getByLabelText(copy.page.interval), interval);
    press(copy.page.save);

    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(savedInput().interval).toBe(seconds);
  });

  it('brings a problem row on screen when it is beyond the rows that are shown', async () => {
    const accounts = Array.from({ length: 250 }, (_, index) => ({ dn: String(5000 + index), authId: '' }));
    server = [{ ...lab, hasDefault: false, dnCount: 350, accounts, ranges: [{ startDn: '1000', endDn: '1099' }] }];
    renderPage();
    await screen.findByDisplayValue('5000');
    importCsv('dn,authid,password\n1050,,pw-1050\n');
    await waitFor(() => expect(backend.toastSuccess).toHaveBeenCalledWith(formatMessage(copy.page.csvImported, { count: 1 })));
    expect(screen.getAllByRole('row')).toHaveLength(201);

    press(copy.page.save);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      formatMessage(copy.page.rowIssue, { row: 252, issue: copy.page.rowIssues.overlap }),
    );
    expect(cell('dn', 252)).toHaveValue('1050');
    expect(cell('dn', 252)).toHaveAttribute('aria-invalid', 'true');
    expect(cell('dn', 252)).toHaveFocus();
    expect(backend.save).not.toHaveBeenCalled();
  });
});

describe('importing accounts from CSV', () => {
  it('refuses a file with bad lines, names each line and leaves the table alone', async () => {
    server = [labDetail];
    renderPage();
    await screen.findByDisplayValue('0200');

    importCsv(`dn,authid,password\n0200,alice,${secret}-1\n,bob,${secret}-2\n0300,carol,\n`);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(copy.page.csvRejected);
    expect(alert).toHaveTextContent(formatMessage(copy.page.csvLine, { line: 3, reason: copy.page.csvReasons.dn }));
    expect(alert).toHaveTextContent(formatMessage(copy.page.csvLine, { line: 4, reason: copy.page.csvReasons.password }));
    expect(alert).not.toHaveTextContent(secret);
    expect(screen.getAllByRole('row')).toHaveLength(5);
    expect(cell('authId', 2)).toHaveValue('alice');
    expect(cell('password', 2)).toHaveValue('');
    expect(backend.toastSuccess).not.toHaveBeenCalled();
  });

  it('lists the first five bad lines and counts the rest', async () => {
    renderPage();
    await startDraft('Lab A');
    importCsv(['dn,authid,password', ...Array.from({ length: 8 }, () => ',,pw')].join('\n'));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getAllByRole('listitem')).toHaveLength(5);
    expect(alert).toHaveTextContent(formatMessage(copy.page.csvLine, { line: 6, reason: copy.page.csvReasons.dn }));
    expect(alert).not.toHaveTextContent(formatMessage(copy.page.csvLine, { line: 7, reason: copy.page.csvReasons.dn }));
    expect(alert).toHaveTextContent(formatMessage(copy.page.csvMore, { count: 3 }));
  });

  it.each([
    ['a file without the header', '0200,alice,pw-1\n', 'header'],
    ['a header without accounts', 'dn,authid,password\n', 'empty'],
    ['more than 10000 accounts', `dn,authid,password\n${'7,,pw\n'.repeat(10_001)}`, 'tooMany'],
  ] as const)('refuses %s', async (_name, text, problem) => {
    renderPage();
    await startDraft('Lab A');
    importCsv(text);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(copy.page.csvRejected);
    expect(alert).toHaveTextContent(copy.page.csvProblems[problem]);
    expect(screen.getAllByRole('row')).toHaveLength(2);
  });

  it('refuses a file larger than 2 MB without reading it', async () => {
    renderPage();
    await startDraft('Lab A');
    const file = new File(['dn,authid,password\n0200,,pw\n'], 'accounts.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'size', { value: 2 * 1024 * 1024 + 1 });
    const read = vi.spyOn(file, 'text');
    fireEvent.change(screen.getByLabelText(copy.page.importCsv), { target: { files: [file] } });

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.page.csvProblems.tooLarge);
    expect(read).not.toHaveBeenCalled();
  });

  it('says so when the file cannot be read', async () => {
    renderPage();
    await startDraft('Lab A');
    const file = new File(['dn,authid,password\n0200,,pw\n'], 'accounts.csv', { type: 'text/csv' });
    vi.spyOn(file, 'text').mockRejectedValue(new DOMException('gone', 'NotReadableError'));
    fireEvent.change(screen.getByLabelText(copy.page.importCsv), { target: { files: [file] } });

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.page.csvProblems.unreadable);
    expect(screen.getAllByRole('row')).toHaveLength(2);
  });

  it('replaces the rows that name the same DN, appends the rest and saves the result', async () => {
    server = [labDetail];
    renderPage();
    await screen.findByDisplayValue('0200');

    importCsv('dn,authid,password\n0200,alice2,pw-0200\n0400,,pw-0400\n2000~2009,,pw-range2\n');

    await waitFor(() => expect(cell('authId', 2)).toHaveValue('alice2'));
    expect(screen.getAllByRole('row')).toHaveLength(7);
    expect(cell('dn', 5)).toHaveValue('0400');
    expect(cell('dn', 6)).toHaveValue('2000~2009');
    expect(backend.toastSuccess).toHaveBeenCalledWith(formatMessage(copy.page.csvImported, { count: 3 }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    press(copy.page.save);

    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(savedInput()).toEqual({
      id: 'lab',
      revision: 'lab-r1',
      name: 'Lab A',
      interval: 0,
      default: { authId: '', password: '' },
      accounts: [
        { dn: '0200', authId: 'alice2', password: 'pw-0200' },
        { dn: '0201', authId: '', password: '' },
        { dn: '0400', authId: '', password: 'pw-0400' },
      ],
      ranges: [
        { startDn: '1000', endDn: '1099', password: '' },
        { startDn: '2000', endDn: '2009', password: 'pw-range2' },
      ],
    });
  });

  it('clears the earlier refusal when the next file is accepted', async () => {
    renderPage();
    await startDraft('Lab A');
    importCsv('0200,alice,pw-1\n');
    await screen.findByRole('alert');

    importCsv('dn,authid,password\n0200,alice,pw-1\n');

    await waitFor(() => expect(cell('dn', 1)).toHaveValue('0200'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(2);
  });
});

describe('backend answers', () => {
  it.each([
    ['register_profile_invalid: private backend detail', 'invalid', 1],
    ['register_profile_conflict: private backend detail', 'conflict', 2],
    ['register_profile_unavailable: private backend detail', 'unavailable', 1],
  ] as const)('shows %s in safe words and keeps the edits', async (message, key, listCalls) => {
    server = [labDetail];
    backend.save.mockRejectedValue(new Error(message));
    renderPage();
    await screen.findByDisplayValue('0200');
    type(screen.getByLabelText(copy.page.name), 'Lab B');
    type(cell('password', 2), 'typed-pw');
    press(copy.page.save);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(copy.errors[key]);
    expect(alert).not.toHaveTextContent('private backend detail');
    await waitFor(() => expect(screen.getByRole('button', { name: copy.page.save })).toBeEnabled());
    expect(backend.list).toHaveBeenCalledTimes(listCalls);
    expect(screen.getByLabelText(copy.page.name)).toHaveValue('Lab B');
    expect(cell('password', 2)).toHaveValue('typed-pw');
    expect(backend.toastSuccess).not.toHaveBeenCalled();
  });

  it('reloads a profile that changed elsewhere and keeps the reason on screen', async () => {
    server = [labDetail];
    renderPage();
    await screen.findByDisplayValue('0200');
    type(screen.getByLabelText(copy.page.name), 'Mine');
    server = [{ ...labDetail, revision: 'lab-r2', name: 'Theirs', accounts: [{ dn: '0777', authId: '' }] }];
    backend.save.mockRejectedValue(new Error('register_profile_changed'));
    press(copy.page.save);

    expect(await screen.findByDisplayValue('0777')).toBe(cell('dn', 2));
    expect(screen.getByLabelText(copy.page.name)).toHaveValue('Theirs');
    expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.changed);
    expect(listed('Theirs')).toHaveAttribute('aria-pressed', 'true');

    backend.save.mockResolvedValue({ ...lab, revision: 'lab-r3', name: 'Theirs' });
    press(copy.page.save);
    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(2));
    expect(savedInput(1)).toMatchObject({ id: 'lab', revision: 'lab-r2', name: 'Theirs' });
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('opens the accounts once the profile store answers again', async () => {
    server = [labDetail];
    backend.get.mockRejectedValueOnce(new Error('register_profile_unavailable'));
    renderPage();

    fireEvent.click(within(await screen.findByRole('alert')).getByRole('button', { name: copy.page.retry }));

    expect(await screen.findByDisplayValue('0200')).toBe(cell('dn', 2));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('explains why the accounts of a profile cannot be opened and still lets it be deleted', async () => {
    server = [labDetail];
    backend.get.mockRejectedValue(new Error('register_profile_unavailable: sealing key missing'));
    renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(copy.errors.unavailable);
    expect(alert).not.toHaveTextContent('sealing key');
    expect(screen.queryByLabelText(copy.page.name)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.page.save })).not.toBeInTheDocument();

    press(copy.page.delete);
    fireEvent.click(await screen.findByRole('button', { name: 'OK' }));

    await waitFor(() => expect(backend.remove.mock.calls).toEqual([['workspace-a', 'lab', 'lab-r1']]));
    expect(await screen.findByText(copy.page.empty)).toBeVisible();
  });
});

describe('deleting a profile', () => {
  it('asks first and deletes nothing when the question is declined', async () => {
    server = [labDetail, uatDetail];
    renderPage();
    await screen.findByDisplayValue('0200');

    press(copy.page.delete);
    expect(await screen.findByText(formatMessage(copy.page.deleteConfirm, { name: 'Lab A' }))).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(backend.remove).not.toHaveBeenCalled();
    expect(listed('Lab A')).toHaveAttribute('aria-pressed', 'true');
  });

  it('deletes the selected revision once confirmed, forgets its pins and opens what is left', async () => {
    server = [labDetail, uatDetail];
    setDefaultRegisterProfile('lab');
    pinRegisterProfile('scenario-1', 'lab');
    pinRegisterProfile('scenario-2', 'uat');
    renderPage();
    await screen.findByDisplayValue('0200');

    press(copy.page.delete);
    fireEvent.click(await screen.findByRole('button', { name: 'OK' }));

    await waitFor(() => expect(backend.remove.mock.calls).toEqual([['workspace-a', 'lab', 'lab-r1']]));
    await screen.findByDisplayValue('0300');
    expect(listed('Customer UAT')).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByRole('list', { name: copy.page.title })).getAllByRole('listitem')).toHaveLength(1);
    expect(getRegisterOverlay()).toEqual({ pins: { 'scenario-2': 'uat' } });
    expect(backend.toastSuccess).toHaveBeenCalledWith(copy.page.deleted);
  });

  it('shows why the backend refused and reloads the list', async () => {
    server = [labDetail];
    backend.remove.mockRejectedValue(new Error('register_profile_changed'));
    renderPage();
    await screen.findByDisplayValue('0200');

    press(copy.page.delete);
    fireEvent.click(await screen.findByRole('button', { name: 'OK' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.errors.changed);
    await waitFor(() => expect(backend.list).toHaveBeenCalledTimes(2));
    expect(listed('Lab A')).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('workspace default', () => {
  it('sets and clears the default from the selected profile', async () => {
    server = [labDetail, uatDetail];
    setDefaultRegisterProfile('lab');
    renderPage();
    await screen.findByDisplayValue('0200');
    expect(screen.getByRole('button', { name: copy.page.clearDefault })).toBeVisible();

    fireEvent.click(listed('Customer UAT'));
    await screen.findByDisplayValue('0300');
    press(copy.page.makeDefault);

    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'uat', pins: {} });
    expect(within(listed('Customer UAT')).getByText(copy.page.isDefault)).toBeVisible();
    expect(within(listed('Lab A')).queryByText(copy.page.isDefault)).not.toBeInTheDocument();

    press(copy.page.clearDefault);

    expect(getRegisterOverlay()).toEqual({ pins: {} });
    expect(screen.queryByText(copy.page.isDefault)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.page.makeDefault })).toBeVisible();
    expect(backend.save).not.toHaveBeenCalled();
  });

  it('offers no default control for a draft', async () => {
    renderPage();
    await startDraft('Lab A');
    expect(screen.queryByRole('button', { name: copy.page.makeDefault })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.page.delete })).not.toBeInTheDocument();
  });
});

describe('quick test', () => {
  function registerTest() {
    return screen.getByRole('button', { name: copy.page.registerTest });
  }

  it('registers every DN of the profile on the chosen PBX', async () => {
    server = [labDetail];
    renderPage();
    await screen.findByDisplayValue('0200');
    expect(screen.getByRole('combobox', { name: copy.page.pbx })).toHaveTextContent('Main PBX');

    await chooseOption(screen.getByRole('combobox', { name: copy.page.pbx }), 'Backup PBX');
    fireEvent.click(registerTest());

    await waitFor(() => expect(backend.runRegisterCheck).toHaveBeenCalledTimes(1));
    expect(backend.runRegisterCheck.mock.calls[0]).toEqual([{ profile: labDetail, pbx: backupPbx, locale: 'en' }]);
    await waitFor(() => expect(registerTest()).toBeEnabled());
    expect(registerTest()).not.toHaveAccessibleDescription();
  });

  it('holds both actions while the registration test runs and shows why it could not start', async () => {
    server = [labDetail];
    const check = Promise.withResolvers<void>();
    backend.runRegisterCheck.mockReturnValueOnce(check.promise);
    renderPage();
    await screen.findByDisplayValue('0200');
    await chooseOption(screen.getByRole('combobox', { name: copy.page.scenario }), 'Extension call');

    fireEvent.click(registerTest());
    expect(registerTest()).toBeDisabled();
    expect(screen.getByRole('button', { name: copy.page.run })).toBeDisabled();
    fireEvent.click(registerTest());

    await act(async () => check.reject(new Error('The PBX refused the test run.')));

    expect(await screen.findByRole('alert')).toHaveTextContent('The PBX refused the test run.');
    expect(registerTest()).toBeEnabled();
    expect(screen.getByRole('button', { name: copy.page.run })).toBeEnabled();
    expect(backend.runRegisterCheck).toHaveBeenCalledTimes(1);
  });

  it('cannot test registration with only a default account and says what is missing', async () => {
    server = [sharedDetail];
    renderPage();
    await screen.findByDisplayValue('*');

    expect(registerTest()).toBeDisabled();
    expect(registerTest()).toHaveAccessibleDescription(copy.page.registerTestNeedsDn);
    expect(screen.getByText(copy.page.registerTestNeedsDn)).toBeVisible();
  });

  it('cannot test registration in a workspace that blocks pool runs', async () => {
    server = [labDetail];
    backend.preflight.mockResolvedValue({ access: 'production', limitFD: 0, availableFD: null });
    renderPage();
    await screen.findByDisplayValue('0200');

    await waitFor(() => expect(registerTest()).toBeDisabled());
    expect(registerTest()).toHaveAccessibleDescription(copy.page.registerTestBlocked);
    expect(screen.getByText(copy.page.registerTestBlocked)).toBeVisible();
  });

  it('cannot start anything while another run is active', async () => {
    server = [labDetail];
    useExecutionStore.setState({ status: 'running' });
    renderPage();
    await screen.findByDisplayValue('0200');
    await chooseOption(screen.getByRole('combobox', { name: copy.page.scenario }), 'Extension call');

    expect(registerTest()).toBeDisabled();
    expect(registerTest()).toHaveAccessibleDescription(copy.page.runActive);
    expect(screen.getByRole('button', { name: copy.page.run })).toBeDisabled();
    expect(screen.getByRole('button', { name: copy.page.run })).toHaveAccessibleDescription(copy.page.runActive);

    act(() => useExecutionStore.setState({ status: 'idle' }));

    expect(registerTest()).toBeEnabled();
    expect(screen.getByRole('button', { name: copy.page.run })).toBeEnabled();
    expect(screen.queryByText(copy.page.runActive)).not.toBeInTheDocument();
  });

  it('cannot test registration without a PBX', async () => {
    server = [labDetail];
    settings.pbxInstances = [];
    renderPage();
    await screen.findByDisplayValue('0200');

    expect(registerTest()).toBeDisabled();
    expect(registerTest()).toHaveAccessibleDescription(copy.page.registerTestNeedsPbx);
  });

  it('runs the chosen scenario once with this profile, links to it and leaves pins alone', async () => {
    server = [labDetail, uatDetail];
    setDefaultRegisterProfile('uat');
    pinRegisterProfile('scenario-1', 'uat');
    renderPage();
    await screen.findByDisplayValue('0300');
    fireEvent.click(listed('Lab A'));
    await screen.findByDisplayValue('0200');

    const run = screen.getByRole('button', { name: copy.page.run });
    expect(run).toBeDisabled();
    expect(screen.queryByRole('link', { name: copy.page.openRun })).not.toBeInTheDocument();
    await chooseOption(screen.getByRole('combobox', { name: copy.page.scenario }), 'Extension call');
    fireEvent.click(run);

    await waitFor(() => expect(backend.startScenario.mock.calls).toEqual([['scenario-1', { registerProfileId: 'lab' }]]));
    expect(await screen.findByRole('link', { name: copy.page.openRun })).toHaveAttribute('href', '/flow/scenario-1');
    expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'uat', pins: { 'scenario-1': 'uat' } });
    expect(backend.runRegisterCheck).not.toHaveBeenCalled();
  });

  it('clears the earlier registration results when a scenario run starts', async () => {
    server = [labDetail];
    useExecutionStore.setState({
      registrations: {
        pool: {
          instanceId: 'pool',
          total: 2,
          registered: 1,
          failed: 1,
          done: true,
          items: {
            '1001': {
              dn: '1001',
              status: 'failed',
              code: 403,
              reason: 'Forbidden',
              authUser: '1001',
              registrar: 'udp://10.0.0.5:5060',
              expires: 0,
            },
          },
        },
      },
    });
    renderPage();
    await screen.findByDisplayValue('0200');
    expect(screen.getByRole('region', { name: copy.board.title })).toHaveTextContent('1001');

    await chooseOption(screen.getByRole('combobox', { name: copy.page.scenario }), 'Queue call');
    fireEvent.click(screen.getByRole('button', { name: copy.page.run }));

    await waitFor(() => expect(backend.startScenario.mock.calls).toEqual([['scenario-2', { registerProfileId: 'lab' }]]));
    expect(screen.queryByRole('region', { name: copy.board.title })).not.toBeInTheDocument();
  });

  it('shows why the scenario run could not start and offers no link to it', async () => {
    server = [labDetail];
    backend.startScenario.mockRejectedValue(new Error('start scenario: register_profile_unmatched: 0201, 0202 (+3)'));
    renderPage();
    await screen.findByDisplayValue('0200');
    await chooseOption(screen.getByRole('combobox', { name: copy.page.scenario }), 'Extension call');
    fireEvent.click(screen.getByRole('button', { name: copy.page.run }));

    expect(await screen.findByRole('alert')).toHaveTextContent(formatMessage(copy.errors.unmatched, { dns: '0201, 0202 (+3)' }));
    expect(screen.queryByRole('link', { name: copy.page.openRun })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.page.run })).toBeEnabled();
  });

  it('waits for the profile to be saved before it offers a test', async () => {
    server = [labDetail];
    renderPage();
    await screen.findByDisplayValue('0200');
    expect(registerTest()).toBeEnabled();

    type(screen.getByLabelText(copy.page.name), 'Lab B');
    expect(screen.queryByRole('button', { name: copy.page.registerTest })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.page.run })).not.toBeInTheDocument();
    expect(screen.getByText(copy.page.quickTestNeedsSave)).toBeVisible();

    type(screen.getByLabelText(copy.page.name), 'Lab A');
    expect(registerTest()).toBeEnabled();
    expect(screen.queryByText(copy.page.quickTestNeedsSave)).not.toBeInTheDocument();

    press(copy.page.add);
    expect(screen.queryByRole('button', { name: copy.page.registerTest })).not.toBeInTheDocument();
    expect(screen.getByText(copy.page.quickTestNeedsSave)).toBeVisible();
  });
});
