import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type * as WailsRuntime from '@wailsio/runtime';
import { OverlayProvider } from 'overlay-kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import type { RegistrationSummary } from '@/features/execution/types/execution';
import type * as AppSettings from '@/features/settings/store/app-settings-store';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { workspaceQuery } from '@/features/workspaces/initialize';
import { formatMessage, getTranslations } from '@/lib/i18n/messages';
import queryClient from '@/lib/query-client';
import { chooseOption } from '@/test/choose-option';
import type { RegisterProfile, RegisterProfileDetail, RegisterProfileInput } from '../types';
import { RegisterProfilesPage } from './register-profiles-page';

const backend = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  selection: vi.fn(),
  setDefault: vi.fn(),
  preflight: vi.fn(),
  environment: vi.fn(),
  runRegisterCheck: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));
const settings = vi.hoisted(() => ({ pbxInstances: [] as PbxInstanceSettings[] }));

vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: backend.list,
  GetRegisterProfile: backend.get,
  SaveRegisterProfile: backend.save,
  DeleteRegisterProfile: backend.remove,
  GetRegisterSelection: backend.selection,
  SetRegisterDefault: backend.setDefault,
}));

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  PreflightDesk: backend.preflight,
}));

vi.mock('@/features/settings/store/app-settings-store', async (importOriginal) => ({
  ...(await importOriginal<typeof AppSettings>()),
  usePbxInstances: () => settings.pbxInstances,
}));

vi.mock('@/features/desk/register-check', () => ({
  REGISTER_FAILURE_LIMIT: 3,
  runRegisterCheck: backend.runRegisterCheck,
}));

vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof WailsRuntime>()),
  System: { Environment: backend.environment },
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: 'en', messages: getTranslations('en') }),
}));

vi.mock('sonner', () => ({ toast: { success: backend.toastSuccess, error: backend.toastError } }));

const copy = getTranslations('en').registerProfiles;
const secret = 'synthetic-Pa55-word';

const lab: RegisterProfile = {
  id: 'lab',
  revision: 'lab-r1',
  name: 'Lab A',
  hasDefault: true,
  defaultAuthId: '',
  dnCount: 102,
};
const labDetail: RegisterProfileDetail = {
  ...lab,
  defaultHasPassword: true,
  accounts: [{ dn: '0200', authId: 'alice', hasPassword: true }, { dn: '0201', authId: '', hasPassword: true }],
  ranges: [{ startDn: '1000', endDn: '1099', hasPassword: true }],
};
const uatDetail: RegisterProfileDetail = {
  id: 'uat',
  revision: 'uat-r1',
  name: 'Customer UAT',
  hasDefault: false,
  defaultAuthId: '',
  dnCount: 1,
  defaultHasPassword: false,
  accounts: [{ dn: '0300', authId: 'carol', hasPassword: true }],
  ranges: [],
};
const sharedDetail: RegisterProfileDetail = {
  id: 'shared',
  revision: 'shared-r1',
  name: 'Shared',
  hasDefault: true,
  defaultAuthId: 'trunk',
  dnCount: 0,
  defaultHasPassword: true,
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
let selection: { defaultProfileId: string; pins: Record<string, string> };
let created = 0;

function renderPage() {
  return render(
    <OverlayProvider>
      <RegisterProfilesPage />
    </OverlayProvider>,
  );
}

function card(name: string) {
  return within(screen.getByRole('list', { name: copy.page.title })).getByRole('listitem', { name });
}

function defaultBadge(name: string) {
  return within(card(name)).queryByText(copy.page.isDefault);
}

function cell(field: 'dn' | 'authId' | 'password', row: number) {
  return screen.getByLabelText(formatMessage(copy.page.rowField, { field: copy.page[field], row }));
}

function savedAccounts(count: number) {
  return Array.from({ length: count }, (_, index) => ({ dn: String(5000 + index), authId: '', hasPassword: true }));
}

function type(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

function pressOn(profile: string, name: string) {
  fireEvent.click(within(card(profile)).getByRole('button', { name }));
}

function importCsv(text: string) {
  fireEvent.change(screen.getByLabelText(copy.page.importCsv), {
    target: { files: [new File([text], 'accounts.csv', { type: 'text/csv' })] },
  });
}

async function openProfile(name: string) {
  renderPage();
  fireEvent.click(await screen.findByRole('listitem', { name }));
  await screen.findByLabelText(copy.page.name);
}

async function startDraft(name: string) {
  await waitFor(() => expect(screen.getByRole('button', { name: copy.page.add })).toBeEnabled());
  press(copy.page.add);
  type(await screen.findByLabelText(copy.page.name), name);
}

async function dialogClosed() {
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

function savedInput(call = 0): RegisterProfileInput {
  return backend.save.mock.calls[call][1];
}

beforeEach(() => {
  server = [];
  selection = { defaultProfileId: '', pins: {} };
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
      hasDefault: input.default !== null,
      defaultAuthId: input.default?.authId ?? '',
      defaultHasPassword: Boolean(input.default?.password || input.default?.keepPassword),
      dnCount: input.accounts.length,
      accounts: input.accounts.map(({ dn, authId, password, keepPassword }) => ({
        dn, authId, hasPassword: Boolean(password || keepPassword),
      })),
      ranges: input.ranges.map(({ startDn, endDn, password, keepPassword }) => ({
        startDn, endDn, hasPassword: Boolean(password || keepPassword),
      })),
    };
    server = current ? server.map((profile) => (profile === current ? next : profile)) : [...server, next];
    return next;
  });
  backend.remove.mockImplementation(async (_workspace: string, id: string) => {
    server = server.filter((profile) => profile.id !== id);
    selection = {
      defaultProfileId: selection.defaultProfileId === id ? '' : selection.defaultProfileId,
      pins: Object.fromEntries(Object.entries(selection.pins).filter(([, pinned]) => pinned !== id)),
    };
  });
  backend.selection.mockImplementation(async () => selection);
  backend.setDefault.mockImplementation(async (_workspace: string, id: string) => {
    selection = { ...selection, defaultProfileId: id };
  });
  backend.preflight.mockResolvedValue({ access: 'allowed', limitFD: 1024, availableFD: 900 });
  backend.environment.mockResolvedValue({ PlatformInfo: { mode: 'desktop' } });
  backend.runRegisterCheck.mockResolvedValue(undefined);
  queryClient.setQueryData(workspaceQuery.queryKey, { activeId: 'workspace-a', workspaces: [] });
  settings.pbxInstances = [mainPbx, backupPbx];
  useExecutionStore.setState({ status: 'idle', registrations: {} });
});

describe('profile cards', () => {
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

  it.each(['list', 'selection'] as const)(
    'says in safe words that the profile store is unavailable when the %s cannot be read and loads again on request',
    async (source) => {
      backend[source].mockRejectedValueOnce(new Error('register_profile_unavailable: keyring account details'));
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
    },
  );

  it('shows what each profile covers and marks only the workspace default', async () => {
    server = [labDetail, uatDetail, sharedDetail];
    selection = { defaultProfileId: 'uat', pins: {} };
    renderPage();
    await screen.findByRole('listitem', { name: 'Lab A' });

    expect(card('Lab A')).toHaveTextContent('102 DNs and every other DN');
    expect(card('Customer UAT')).toHaveTextContent('1 DN');
    expect(card('Customer UAT')).not.toHaveTextContent('other');
    expect(card('Shared')).toHaveTextContent('Every DN');
    expect(defaultBadge('Customer UAT')).toBeVisible();
    expect(defaultBadge('Lab A')).not.toBeInTheDocument();
    expect(defaultBadge('Shared')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says nothing about a default while there is only one profile to use', async () => {
    server = [labDetail];
    selection = { defaultProfileId: 'lab', pins: {} };
    renderPage();
    await screen.findByRole('listitem', { name: 'Lab A' });

    expect(defaultBadge('Lab A')).not.toBeInTheDocument();
    expect(within(card('Lab A')).getAllByRole('button').map((button) => button.textContent || button.title)).toEqual([
      copy.page.delete,
      copy.page.test,
    ]);
  });

  it('opens the editor from the card and the keyboard, but not from the buttons on the card', async () => {
    server = [labDetail, uatDetail];
    renderPage();
    await screen.findByRole('listitem', { name: 'Lab A' });

    pressOn('Lab A', copy.page.makeDefault);
    await waitFor(() => expect(defaultBadge('Lab A')).toBeVisible());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.keyDown(card('Lab A'), { key: 'Enter' });
    expect(await screen.findByRole('dialog', { name: copy.page.editProfile })).toBeInTheDocument();
    expect(await screen.findByLabelText(copy.page.name)).toHaveValue('Lab A');
    press(copy.page.cancel);
    await dialogClosed();

    fireEvent.click(card('Lab A'));
    expect(await screen.findByRole('dialog', { name: copy.page.editProfile })).toBeInTheDocument();
  });

  it('says that the accounts are loading while a profile opens', async () => {
    server = [labDetail];
    const pending = Promise.withResolvers<RegisterProfileDetail>();
    backend.get.mockReturnValueOnce(pending.promise);
    renderPage();
    fireEvent.click(await screen.findByRole('listitem', { name: 'Lab A' }));

    expect(await screen.findByText(copy.page.detailLoading)).toBeVisible();
    expect(screen.queryByRole('button', { name: copy.page.save })).not.toBeInTheDocument();

    await act(async () => pending.resolve(labDetail));

    expect(await screen.findByDisplayValue('0200')).toBe(cell('dn', 2));
    expect(screen.queryByText(copy.page.detailLoading)).not.toBeInTheDocument();
    expect(screen.getByLabelText(copy.page.name)).toHaveFocus();
  });

  it('gives the focus back to what opened a dialog when it is closed', async () => {
    server = [labDetail];
    renderPage();
    await screen.findByRole('listitem', { name: 'Lab A' });

    fireEvent.click(card('Lab A'));
    await screen.findByLabelText(copy.page.name);
    press(copy.page.cancel);
    await waitFor(() => expect(card('Lab A')).toHaveFocus());

    pressOn('Lab A', copy.page.test);
    await screen.findByRole('button', { name: copy.page.startTest });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await dialogClosed();
    await waitFor(() => expect(card('Lab A')).toHaveFocus());

    press(copy.page.add);
    await screen.findByLabelText(copy.page.name);
    press(copy.page.cancel);
    await waitFor(() => expect(screen.getByRole('button', { name: copy.page.add })).toHaveFocus());

    pressOn('Lab A', copy.page.delete);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(card('Lab A')).toHaveFocus());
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
  it('needs nothing but a name', async () => {
    renderPage();
    await startDraft('Lab A');
    expect(cell('dn', 1)).toHaveAttribute('placeholder', copy.page.dnPlaceholder);
    expect(cell('authId', 1)).toHaveAttribute('placeholder', copy.page.authIdPlaceholder);
    expect(cell('password', 1)).toHaveAttribute('placeholder', copy.page.passwordPlaceholder);
    press(copy.page.save);

    await dialogClosed();
    expect(savedInput()).toEqual({
      id: '',
      revision: '',
      name: 'Lab A',
      default: { authId: '', password: '' },
      accounts: [],
      ranges: [],
    });
    expect(card('Lab A')).toHaveTextContent(copy.page.everyDn);
  });

  it('saves a DN without a password', async () => {
    renderPage();
    await startDraft('Lab A');
    type(cell('dn', 1), '0200');
    press(copy.page.save);

    await dialogClosed();
    expect(savedInput()).toMatchObject({ default: null, accounts: [{ dn: '0200', authId: '', password: '' }] });
    expect(savedInput().accounts[0]).not.toHaveProperty('keepPassword');
    fireEvent.click(card('Lab A'));
    await waitFor(() => expect(cell('dn', 1)).toHaveValue('0200'));
    expect(cell('password', 1)).toHaveAttribute('placeholder', copy.page.passwordPlaceholder);
  });

  it('sends a single DN, a range and the account for every DN exactly as typed', async () => {
    renderPage();
    await startDraft('  Lab A ');
    expect(screen.getByRole('dialog', { name: copy.page.newProfile })).toBeInTheDocument();
    type(cell('dn', 1), '0200');
    type(cell('authId', 1), ' alice ');
    type(cell('password', 1), ' pw 0200 ');
    press(copy.page.addAccount);
    expect(cell('dn', 2)).toHaveFocus();
    type(cell('dn', 2), '1000-1099');
    type(cell('password', 2), 'pw-range');
    press(copy.page.addAccount);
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
        default: { authId: 'trunk', password: 'pw-any' },
        accounts: [{ dn: '0200', authId: 'alice', password: ' pw 0200 ' }],
        ranges: [{ startDn: '1000', endDn: '1099', password: 'pw-range' }],
      },
    ]);
    await dialogClosed();
    expect(backend.toastSuccess).toHaveBeenCalledWith(copy.page.saved);
    await waitFor(() => expect(card('Lab A')).toHaveFocus());
  });

  it('ignores rows that were left blank', async () => {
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

    await dialogClosed();
    expect(defaultBadge('Lab A')).not.toBeInTheDocument();

    await startDraft('Customer UAT');
    type(cell('dn', 1), '0300');
    type(cell('password', 1), 'pw-0300');
    press(copy.page.save);

    await dialogClosed();
    expect(defaultBadge('Customer UAT')).not.toBeInTheDocument();
    expect(defaultBadge('Lab A')).toBeVisible();
    expect(backend.setDefault.mock.calls).toEqual([['workspace-a', 'created-1']]);
  });

  it('keeps the first profile when it could not be made the default and says why', async () => {
    backend.setDefault.mockRejectedValue(new Error('register_profile_unavailable: private backend detail'));
    renderPage();
    await startDraft('Lab A');
    type(cell('dn', 1), '*');
    type(cell('password', 1), 'pw-any');
    press(copy.page.save);

    await dialogClosed();
    expect(card('Lab A')).toBeVisible();
    expect(defaultBadge('Lab A')).not.toBeInTheDocument();
    expect(backend.toastSuccess).toHaveBeenCalledWith(copy.page.saved);
    expect(backend.toastError.mock.calls).toEqual([[copy.errors.unavailable]]);
  });

  it('does not pick a default when profiles already exist without one', async () => {
    server = [labDetail, uatDetail];
    renderPage();
    await startDraft('Third');
    type(cell('dn', 1), '0400');
    type(cell('password', 1), 'pw-0400');
    press(copy.page.save);

    await dialogClosed();
    expect(card('Third')).toBeVisible();
    expect(backend.setDefault).not.toHaveBeenCalled();
  });

  it('keeps typed passwords out of the query cache, mutation variables and the page', async () => {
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

    await dialogClosed();
    fireEvent.click(card('Lab A'));
    await waitFor(() => expect(cell('password', 1)).toHaveAttribute('placeholder', copy.page.passwordSaved));
    expect(savedInput().accounts[0].password).toBe(`${secret}-1`);
    expect(inFlight?.mutations).toContain('register-profiles');
    expect(inFlight?.mutations).not.toContain(secret);
    expect(inFlight?.queries).not.toContain(secret);
    expect(JSON.stringify(queryClient.getQueryCache().getAll().map((query) => query.state.data))).not.toContain(secret);
    expect(document.body.innerHTML).not.toContain(secret);
    expect(cell('password', 1)).toHaveValue('');
  });
});

describe('editing a profile', () => {
  it('keeps the saved passwords of untouched rows and replaces only the one that is typed', async () => {
    server = [labDetail];
    await openProfile('Lab A');

    expect([1, 2, 3, 4].map((row) => (cell('dn', row) as HTMLInputElement).value)).toEqual(['', '0200', '0201', '1000~1099']);
    expect(screen.getByLabelText(copy.page.name)).toHaveValue('Lab A');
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
        default: { authId: '', password: '', keepPassword: true },
        accounts: [
          { dn: '0200', authId: 'alice2', password: '', keepPassword: true },
          { dn: '0201', authId: '', password: 'new-pw' },
        ],
        ranges: [{ startDn: '1000', endDn: '1099', password: '', keepPassword: true }],
      },
    ]);
    await dialogClosed();
    fireEvent.click(card('Lab A'));
    expect(await screen.findByDisplayValue('alice2')).toBe(cell('authId', 2));
    expect(cell('password', 3)).toHaveValue('');
  });

  it('sends the next revision on a second save', async () => {
    server = [uatDetail];
    await openProfile('Customer UAT');
    type(cell('authId', 1), 'carol2');
    press(copy.page.save);
    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(savedInput()).toMatchObject({ id: 'uat', revision: 'uat-r1' });

    await dialogClosed();
    fireEvent.click(card('Customer UAT'));
    await waitFor(() => expect(cell('authId', 1)).toHaveValue('carol2'));
    type(screen.getByLabelText(copy.page.name), 'Customer UAT 2');
    press(copy.page.save);
    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(2));
    expect(savedInput(1)).toMatchObject({ id: 'uat', revision: 'uat-r1+', name: 'Customer UAT 2' });
  });

  it('does not carry a saved password over to another DN', async () => {
    server = [labDetail];
    await openProfile('Lab A');

    type(cell('dn', 2), '0210');
    expect(cell('password', 2)).toHaveAttribute('placeholder', copy.page.passwordPlaceholder);
    type(cell('dn', 2), '0200');
    expect(cell('password', 2)).toHaveAttribute('placeholder', copy.page.passwordSaved);
    type(cell('dn', 2), '0210');
    press(copy.page.save);

    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(savedInput().accounts).toEqual([
      { dn: '0210', authId: 'alice', password: '' },
      { dn: '0201', authId: '', password: '', keepPassword: true },
    ]);
  });

  it('drops unsaved edits and typed passwords when the dialog is cancelled', async () => {
    server = [labDetail];
    await openProfile('Lab A');
    type(screen.getByLabelText(copy.page.name), 'Edited');
    type(cell('password', 2), 'typed-pw');
    press(copy.page.cancel);
    await dialogClosed();

    fireEvent.click(card('Lab A'));
    expect(await screen.findByLabelText(copy.page.name)).toHaveValue('Lab A');
    expect(cell('password', 2)).toHaveValue('');
    press(copy.page.cancel);
    await dialogClosed();

    await startDraft('Draft');
    press(copy.page.cancel);
    await dialogClosed();
    press(copy.page.add);
    expect(await screen.findByLabelText(copy.page.name)).toHaveValue('');
    expect(backend.save).not.toHaveBeenCalled();
  });

  it('shows 200 account rows at a time and reveals the rest on request', async () => {
    server = [{ ...labDetail, hasDefault: false, dnCount: 250, accounts: savedAccounts(250), ranges: [] }];
    await openProfile('Lab A');

    const accountRows = () => document.querySelectorAll('tbody tr');
    expect(accountRows()).toHaveLength(200);
    expect(screen.getByText(formatMessage(copy.page.shownRows, { shown: 200, total: 250 }))).toBeInTheDocument();
    fireEvent.click(screen.getByText(formatMessage(copy.page.showMore, { count: 50 })));
    expect(accountRows()).toHaveLength(250);
    expect(cell('dn', 250)).toHaveValue('5249');
    expect(screen.queryByText(/rows shown$/)).not.toBeInTheDocument();
  });

  it('saves the rows that are not on screen', async () => {
    server = [{ ...labDetail, hasDefault: false, dnCount: 450, accounts: savedAccounts(450), ranges: [] }];
    await openProfile('Lab A');

    expect(screen.getByText(formatMessage(copy.page.showMore, { count: 200 }))).toBeInTheDocument();
    type(cell('authId', 1), 'first');
    press(copy.page.save);

    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));
    expect(savedInput().accounts).toHaveLength(450);
    expect(savedInput().accounts[0]).toEqual({ dn: '5000', authId: 'first', password: '', keepPassword: true });
    expect(savedInput().accounts[449]).toEqual({ dn: '5449', authId: '', password: '', keepPassword: true });
  });
});

describe('checking the form', () => {
  it('does not save a DN cell that looks like a range but is not one and says so only below that cell', async () => {
    renderPage();
    await startDraft('Lab A');
    type(cell('dn', 1), '0200');
    type(cell('password', 1), 'pw');
    press(copy.page.addAccount);
    type(cell('dn', 2), '100~1099');
    type(cell('password', 2), 'pw');
    press(copy.page.save);

    await waitFor(() => expect(cell('dn', 2)).toHaveFocus());
    expect(cell('dn', 2)).toHaveAttribute('aria-invalid', 'true');
    expect(cell('dn', 2)).toHaveAccessibleDescription(copy.page.rowIssues.dn);
    expect(screen.getAllByText(copy.page.rowIssues.dn)).toHaveLength(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(cell('dn', 1)).toHaveAttribute('aria-invalid', 'false');
    expect(backend.save).not.toHaveBeenCalled();

    type(cell('dn', 2), '1000~1099');
    expect(screen.queryByText(copy.page.rowIssues.dn)).not.toBeInTheDocument();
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

  it('does not save an auth ID with a quote', async () => {
    renderPage();
    await startDraft('Lab A');
    type(cell('dn', 1), '0200');
    type(cell('authId', 1), 'al"ice');
    press(copy.page.save);

    await waitFor(() => expect(cell('authId', 1)).toHaveFocus());
    expect(cell('authId', 1)).toHaveAttribute('aria-invalid', 'true');
    expect(cell('authId', 1)).toHaveAccessibleDescription(copy.page.rowIssues.authId);
    expect(backend.save).not.toHaveBeenCalled();
  });

  it('does not save a DN that is listed twice or that sits inside a range', async () => {
    server = [labDetail];
    await openProfile('Lab A');
    press(copy.page.addAccount);
    type(cell('dn', 5), '0201');
    type(cell('password', 5), 'pw');
    press(copy.page.addAccount);
    type(cell('dn', 6), '1050');
    type(cell('password', 6), 'pw');
    press(copy.page.save);

    await waitFor(() => expect(cell('dn', 5)).toHaveFocus());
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

    const name = screen.getByLabelText(copy.page.name);
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription(copy.page.nameRequired);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(backend.save).not.toHaveBeenCalled();

    type(name, 'Lab A');
    expect(screen.queryByText(copy.page.nameRequired)).not.toBeInTheDocument();
  });

  it('brings a problem row on screen when it is beyond the rows that are shown', async () => {
    server = [{ ...labDetail, hasDefault: false, dnCount: 350, accounts: savedAccounts(250) }];
    await openProfile('Lab A');
    importCsv('dn,authid,password\n1050,,pw-1050\n');
    await waitFor(() => expect(backend.toastSuccess).toHaveBeenCalledWith(formatMessage(copy.page.csvImported, { count: 1 })));
    expect(screen.getAllByRole('row')).toHaveLength(201);

    press(copy.page.save);

    await waitFor(() => expect(cell('dn', 252)).toHaveFocus());
    expect(cell('dn', 252)).toHaveValue('1050');
    expect(cell('dn', 252)).toHaveAttribute('aria-invalid', 'true');
    expect(cell('dn', 252)).toHaveAccessibleDescription(copy.page.rowIssues.overlap);
    expect(backend.save).not.toHaveBeenCalled();
  });
});

describe('importing accounts from CSV', () => {
  it('refuses a file with bad lines, names each line and leaves the table alone', async () => {
    server = [labDetail];
    await openProfile('Lab A');

    importCsv(`dn,authid,password\n0200,alice,${secret}-1\n,bob,${secret}-2\n0300,ca\\rol,${secret}-3\n`);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(copy.page.csvRejected);
    expect(alert).toHaveTextContent(formatMessage(copy.page.csvLine, { line: 3, reason: copy.page.csvReasons.dn }));
    expect(alert).toHaveTextContent(formatMessage(copy.page.csvLine, { line: 4, reason: copy.page.csvReasons.authId }));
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
    await openProfile('Lab A');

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
      default: { authId: '', password: '', keepPassword: true },
      accounts: [
        { dn: '0200', authId: 'alice2', password: 'pw-0200' },
        { dn: '0201', authId: '', password: '', keepPassword: true },
        { dn: '0400', authId: '', password: 'pw-0400' },
      ],
      ranges: [
        { startDn: '1000', endDn: '1099', password: '', keepPassword: true },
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
    await openProfile('Lab A');
    type(screen.getByLabelText(copy.page.name), 'Lab B');
    type(cell('password', 2), 'typed-pw');
    press(copy.page.save);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(copy.errors[key]);
    expect(alert).not.toHaveTextContent('private backend detail');
    expect(alert.parentElement).toContainElement(screen.getByRole('button', { name: copy.page.save }));
    await waitFor(() => expect(screen.getByRole('button', { name: copy.page.save })).toBeEnabled());
    expect(backend.list).toHaveBeenCalledTimes(listCalls);
    expect(screen.getByLabelText(copy.page.name)).toHaveValue('Lab B');
    expect(cell('password', 2)).toHaveValue('typed-pw');
    expect(backend.toastSuccess).not.toHaveBeenCalled();
  });

  it('reloads a profile that changed elsewhere and keeps the reason on screen', async () => {
    server = [labDetail];
    await openProfile('Lab A');
    type(screen.getByLabelText(copy.page.name), 'Mine');
    server = [{ ...labDetail, revision: 'lab-r2', name: 'Theirs', accounts: [{ dn: '0777', authId: '', hasPassword: true }] }];
    backend.save.mockRejectedValueOnce(new Error('register_profile_changed'));
    press(copy.page.save);

    expect(await screen.findByDisplayValue('0777')).toBe(cell('dn', 2));
    expect(screen.getByLabelText(copy.page.name)).toHaveValue('Theirs');
    expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.changed);

    press(copy.page.save);
    await dialogClosed();
    expect(savedInput(1)).toMatchObject({ id: 'lab', revision: 'lab-r2', name: 'Theirs' });
    expect(card('Theirs')).toBeVisible();
  });

  it('keeps the dialog open until the save is answered', async () => {
    server = [labDetail];
    const answer = Promise.withResolvers<RegisterProfileDetail>();
    backend.save.mockReturnValueOnce(answer.promise);
    await openProfile('Lab A');
    press(copy.page.save);
    await waitFor(() => expect(backend.save).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('button', { name: copy.page.cancel })).toBeDisabled();
    await act(async () => answer.reject(new Error('register_profile_conflict')));

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.errors.conflict);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await dialogClosed();
  });

  it('opens the accounts once the profile store answers again', async () => {
    server = [labDetail];
    backend.get.mockRejectedValueOnce(new Error('register_profile_unavailable'));
    renderPage();
    fireEvent.click(await screen.findByRole('listitem', { name: 'Lab A' }));

    fireEvent.click(within(await screen.findByRole('alert')).getByRole('button', { name: copy.page.retry }));

    expect(await screen.findByDisplayValue('0200')).toBe(cell('dn', 2));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('explains why the accounts of a profile cannot be opened and still lets it be deleted', async () => {
    server = [labDetail];
    backend.get.mockRejectedValue(new Error('register_profile_unavailable: sealing key missing'));
    renderPage();
    fireEvent.click(await screen.findByRole('listitem', { name: 'Lab A' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(copy.errors.unavailable);
    expect(alert).not.toHaveTextContent('sealing key');
    expect(screen.queryByLabelText(copy.page.name)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.page.save })).not.toBeInTheDocument();
    press(copy.page.cancel);
    await dialogClosed();

    pressOn('Lab A', copy.page.delete);
    fireEvent.click(await screen.findByRole('button', { name: 'OK' }));

    await waitFor(() => expect(backend.remove.mock.calls).toEqual([['workspace-a', 'lab', 'lab-r1']]));
    expect(await screen.findByText(copy.page.empty)).toBeVisible();
  });
});

describe('deleting a profile', () => {
  it('asks first and deletes nothing when the question is declined', async () => {
    server = [labDetail, uatDetail];
    renderPage();
    await screen.findByRole('listitem', { name: 'Lab A' });

    pressOn('Lab A', copy.page.delete);
    expect(await screen.findByText(formatMessage(copy.page.deleteConfirm, { name: 'Lab A' }))).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await dialogClosed();
    expect(backend.remove).not.toHaveBeenCalled();
    expect(card('Lab A')).toBeVisible();
  });

  it('deletes the listed revision once confirmed and drops its default mark', async () => {
    server = [labDetail, uatDetail];
    selection = { defaultProfileId: 'lab', pins: { 'scenario-1': 'lab' } };
    renderPage();
    await screen.findByRole('listitem', { name: 'Lab A' });
    expect(defaultBadge('Lab A')).toBeVisible();

    pressOn('Lab A', copy.page.delete);
    fireEvent.click(await screen.findByRole('button', { name: 'OK' }));

    await waitFor(() => expect(backend.toastSuccess).toHaveBeenCalledWith(copy.page.deleted));
    expect(backend.remove.mock.calls).toEqual([['workspace-a', 'lab', 'lab-r1']]);
    expect(within(screen.getByRole('list', { name: copy.page.title })).getAllByRole('listitem')).toEqual([card('Customer UAT')]);
    expect(screen.queryByText(copy.page.isDefault)).not.toBeInTheDocument();
  });

  it('shows why the backend refused and reloads the list', async () => {
    server = [labDetail];
    backend.remove.mockRejectedValue(new Error('register_profile_changed'));
    renderPage();
    await screen.findByRole('listitem', { name: 'Lab A' });

    pressOn('Lab A', copy.page.delete);
    fireEvent.click(await screen.findByRole('button', { name: 'OK' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.errors.changed);
    await waitFor(() => expect(backend.list).toHaveBeenCalledTimes(2));
    expect(card('Lab A')).toBeVisible();
  });
});

describe('workspace default', () => {
  it('moves the default from one card to another', async () => {
    server = [labDetail, uatDetail];
    selection = { defaultProfileId: 'lab', pins: {} };
    renderPage();
    await screen.findByRole('listitem', { name: 'Lab A' });
    expect(defaultBadge('Lab A')).toBeVisible();

    expect(within(card('Lab A')).queryByRole('button', { name: copy.page.makeDefault })).not.toBeInTheDocument();

    pressOn('Customer UAT', copy.page.makeDefault);
    await waitFor(() => expect(defaultBadge('Customer UAT')).toBeVisible());
    expect(defaultBadge('Lab A')).not.toBeInTheDocument();
    expect(within(card('Lab A')).getByRole('button', { name: copy.page.makeDefault })).toBeVisible();
    expect(backend.setDefault.mock.calls).toEqual([['workspace-a', 'uat']]);
    expect(backend.save).not.toHaveBeenCalled();
  });

  it('says why the default could not be changed and keeps the old one', async () => {
    server = [labDetail, uatDetail];
    selection = { defaultProfileId: 'lab', pins: {} };
    backend.setDefault.mockRejectedValue(new Error('register_profile_unavailable: private backend detail'));
    renderPage();
    await screen.findByRole('listitem', { name: 'Lab A' });

    pressOn('Customer UAT', copy.page.makeDefault);

    await waitFor(() => expect(backend.toastError.mock.calls).toEqual([[copy.errors.unavailable]]));
    expect(defaultBadge('Lab A')).toBeVisible();
    expect(defaultBadge('Customer UAT')).not.toBeInTheDocument();
  });
});

describe('registration test', () => {
  async function openTest(name: string) {
    renderPage();
    await screen.findByRole('listitem', { name });
    pressOn(name, copy.page.test);
    await screen.findByRole('button', { name: copy.page.startTest });
  }

  function registerTest() {
    return screen.getByRole('button', { name: copy.page.startTest });
  }

  function results(counts: Pick<RegistrationSummary, 'total' | 'registered' | 'failed'>, rejected: string[]) {
    const items = rejected.map((dn) => [
      dn,
      { dn, status: 'failed' as const, code: 403, reason: 'Forbidden', authUser: dn, registrar: '10.0.0.5:5060', expires: 0 },
    ]);
    useExecutionStore.setState({
      registrations: { pool: { instanceId: 'pool', ...counts, done: true, items: Object.fromEntries(items) } },
    });
  }

  it('registers every DN of the profile on the chosen PBX', async () => {
    server = [labDetail, uatDetail];
    await openTest('Lab A');
    expect(screen.getByRole('dialog', { name: `${copy.page.test} · Lab A` })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: copy.page.pbx })).toHaveTextContent('Main PBX');

    await chooseOption(screen.getByRole('combobox', { name: copy.page.pbx }), 'Backup PBX');
    fireEvent.click(registerTest());

    await waitFor(() => expect(backend.runRegisterCheck).toHaveBeenCalledTimes(1));
    expect(backend.runRegisterCheck.mock.calls[0]).toEqual([
      { profile: labDetail, pbx: backupPbx, locale: 'en' },
    ]);
    await waitFor(() => expect(registerTest()).toBeEnabled());
    expect(registerTest()).not.toHaveAccessibleDescription();
  });

  it('keeps the chosen PBX for the next test', async () => {
    server = [labDetail, uatDetail];
    await openTest('Lab A');
    await chooseOption(screen.getByRole('combobox', { name: copy.page.pbx }), 'Backup PBX');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await dialogClosed();

    pressOn('Customer UAT', copy.page.test);

    expect(await screen.findByRole('combobox', { name: copy.page.pbx })).toHaveTextContent('Backup PBX');
  });

  it('starts one test at a time and shows why it could not start', async () => {
    server = [labDetail];
    const check = Promise.withResolvers<void>();
    backend.runRegisterCheck.mockReturnValueOnce(check.promise);
    await openTest('Lab A');

    fireEvent.click(registerTest());
    expect(registerTest()).toBeDisabled();
    fireEvent.click(registerTest());

    await act(async () => check.reject(new Error('The PBX refused the test run.')));

    expect(await screen.findByRole('alert')).toHaveTextContent('The PBX refused the test run.');
    expect(registerTest()).toBeEnabled();
    expect(backend.runRegisterCheck).toHaveBeenCalledTimes(1);
  });

  it('cannot test registration with only a default account and says what is missing', async () => {
    server = [sharedDetail];
    await openTest('Shared');

    expect(registerTest()).toBeDisabled();
    expect(registerTest()).toHaveAccessibleDescription(copy.page.testNeedsDn);
    expect(screen.getByText(copy.page.testNeedsDn)).toBeVisible();
  });

  it('cannot test registration in a workspace that blocks pool runs', async () => {
    server = [labDetail];
    backend.preflight.mockResolvedValue({ access: 'production', limitFD: 0, availableFD: null });
    await openTest('Lab A');

    await waitFor(() => expect(registerTest()).toBeDisabled());
    expect(registerTest()).toHaveAccessibleDescription(copy.page.testBlocked);
    expect(screen.getByText(copy.page.testBlocked)).toBeVisible();
  });

  it('cannot start while another run is active', async () => {
    server = [labDetail];
    useExecutionStore.setState({ status: 'running' });
    await openTest('Lab A');

    expect(registerTest()).toBeDisabled();
    expect(registerTest()).toHaveAccessibleDescription(copy.page.runActive);

    act(() => useExecutionStore.setState({ status: 'idle' }));

    expect(registerTest()).toBeEnabled();
    expect(screen.queryByText(copy.page.runActive)).not.toBeInTheDocument();
  });

  it('cannot test registration without a PBX', async () => {
    server = [labDetail];
    settings.pbxInstances = [];
    await openTest('Lab A');

    expect(registerTest()).toBeDisabled();
    expect(registerTest()).toHaveAccessibleDescription(copy.page.testNeedsPbx);
  });

  it('shows registration results only for what was started here', async () => {
    server = [labDetail];
    results({ total: 1, registered: 0, failed: 1 }, ['7777']);
    backend.runRegisterCheck.mockImplementation(async () => results({ total: 102, registered: 101, failed: 1 }, ['1001']));
    await openTest('Lab A');
    expect(screen.queryByRole('region', { name: copy.board.title })).not.toBeInTheDocument();

    fireEvent.click(registerTest());

    const board = await screen.findByRole('region', { name: copy.board.title });
    expect(board).toHaveTextContent('1001');
    expect(board).not.toHaveTextContent('7777');
  });

  it('leaves the refused DNs to the table instead of repeating the first one as an error', async () => {
    server = [labDetail];
    backend.runRegisterCheck.mockImplementation(async () => {
      results({ total: 102, registered: 100, failed: 2 }, ['1001', '1002']);
      throw new Error('register 1001: 403 Forbidden (+1 more)');
    });
    await openTest('Lab A');

    fireEvent.click(registerTest());

    expect(await screen.findByRole('region', { name: copy.board.title })).toHaveTextContent('403 Forbidden');
    await waitFor(() => expect(registerTest()).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/\+1 more/)).not.toBeInTheDocument();
  });

  it('says how many DNs were not tried when it stopped on failures', async () => {
    server = [labDetail];
    const check = Promise.withResolvers<void>();
    backend.runRegisterCheck.mockReturnValueOnce(check.promise);
    await openTest('Lab A');
    fireEvent.click(registerTest());
    act(() => results({ total: 102, registered: 7, failed: 3 }, ['1001', '1002', '1003']));
    const stopped = formatMessage(copy.page.testStopped, { failed: 3, count: 92 });
    expect(screen.queryByText(stopped)).not.toBeInTheDocument();

    await act(async () => check.reject(new Error('register 1001: 403 Forbidden (+2 more)')));

    expect(await screen.findByRole('alert')).toHaveTextContent(stopped);
  });
});
