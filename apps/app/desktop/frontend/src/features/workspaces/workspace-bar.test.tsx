import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { useTestSchedule } from '@/features/execution/hooks/use-test-schedule';
import { usePhone } from '@/features/phone/phone-session';
import { useScenarioStore } from '@/features/scenario/store/scenario-store';
import { I18nProvider } from '@/lib/i18n/provider';
import { runTransientMutation } from '@/lib/query-client';
import { initializeWorkspace } from './initialize';
import { workspaceStorageKey } from './storage';
import { WorkspaceBar, WorkspaceSettings } from './workspace-bar';

const api = vi.hoisted(() => ({
  GetWorkspaces: vi.fn(), CreateWorkspace: vi.fn(), UpdateWorkspace: vi.fn(), SelectWorkspace: vi.fn(),
  LocalPCAPStatus: async () => ({ active: false }),
}));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => api);

const replace = vi.fn();
beforeAll(() => {
  vi.stubGlobal('location', { ...window.location, replace });
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});
afterAll(() => vi.unstubAllGlobals());

const active = { id: 'default', name: 'Seoul', production: true };
const lab = { id: '7f509245-a598-42fd-801e-12c9b069c2e1', name: 'Lab', production: false };
const state = { activeId: active.id, workspaces: [active, lab] };

async function openSettings() {
  api.GetWorkspaces.mockResolvedValueOnce(state);
  await initializeWorkspace();
  render(<I18nProvider><WorkspaceSettings /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Manage workspaces' }));
  return within(screen.getByRole('dialog'));
}

async function openMenu() {
  api.GetWorkspaces.mockResolvedValueOnce(state);
  await initializeWorkspace();
  render(<I18nProvider><WorkspaceBar /></I18nProvider>);
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Seoul' }), { button: 0 });
  return within(screen.getByRole('menu'));
}

function workspaceChanged(data: unknown) {
  const bridge = window as Window & { _wails?: { dispatchWailsEvent(event: { name: string; data: unknown }): void } };
  const runtime = bridge._wails;
  if (!runtime) throw new Error('Wails runtime not initialized');
  act(() => runtime.dispatchWailsEvent({ name: 'workspace:changed', data }));
}

afterEach(() => {
  vi.clearAllMocks();
  act(() => {
    useTestSchedule.setState(useTestSchedule.getInitialState(), true);
    usePhone.setState(usePhone.getInitialState(), true);
    useScenarioStore.setState(useScenarioStore.getInitialState(), true);
  });
});

it('hides the single workspace header until another workspace is created in settings', async () => {
  const single = { ...state, workspaces: [{ ...active, production: false }] };
  api.GetWorkspaces.mockResolvedValueOnce(single);
  api.CreateWorkspace.mockResolvedValueOnce({ ...single, workspaces: [...single.workspaces, lab] });
  await initializeWorkspace();
  render(<I18nProvider><WorkspaceBar /><WorkspaceSettings /></I18nProvider>);
  expect(screen.queryByRole('region', { name: 'Workspace' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Manage workspaces' }));
  fireEvent.click(screen.getByRole('button', { name: 'New workspace' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Lab' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  await screen.findByRole('button', { name: 'Edit Lab' });
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  const trigger = await screen.findByRole('button', { name: 'Seoul' });
  expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  fireEvent.keyDown(trigger, { key: 'Enter' });
  expect(screen.getByRole('menuitemradio', { name: 'Lab', checked: false })).toBeVisible();
});

it('keeps a lone production warning without a switch button', async () => {
  api.GetWorkspaces.mockResolvedValueOnce({ ...state, workspaces: [active] });
  await initializeWorkspace();
  render(<I18nProvider><WorkspaceBar /></I18nProvider>);
  expect(screen.getByText(/Load tests blocked/)).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
});

it('keeps a rejected name editable and creates without switching the active customer', async () => {
  api.CreateWorkspace.mockRejectedValueOnce(new Error('duplicate workspace')).mockResolvedValueOnce({
    ...state, workspaces: [...state.workspaces, { id: 'f6a0da49-c222-486b-a411-09f2a886074f', name: 'Busan', production: false }],
  });
  const dialog = await openSettings();
  fireEvent.click(dialog.getByRole('button', { name: 'New workspace' }));
  const input = dialog.getByRole('textbox', { name: 'Customer or workspace name' });
  fireEvent.change(input, { target: { value: 'Lab' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Create' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent(/already in use/);
  expect(input).toHaveValue('Lab');
  fireEvent.change(input, { target: { value: 'Busan' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Create' }));
  expect(await dialog.findByRole('button', { name: 'Edit Busan' })).toBeEnabled();
  expect(dialog.getByText('Active').closest('li')).toHaveTextContent('Seoul');
  expect(dialog.queryByRole('button', { name: /switch/i })).toBeNull();
  expect(api.SelectWorkspace).not.toHaveBeenCalled();
});

it('switches directly from the checked customer menu and keeps the old document locked through replacement', async () => {
  const request = Promise.withResolvers<typeof state>();
  api.SelectWorkspace.mockReturnValueOnce(request.promise);
  const menu = await openMenu();
  expect(menu.getByRole('menuitemradio', { name: /Seoul/, checked: true })).toHaveTextContent('Production');
  expect(menu.queryByRole('button')).toBeNull();
  const target = menu.getByRole('menuitemradio', { name: 'Lab', checked: false });
  fireEvent.click(target);
  expect(api.SelectWorkspace).toHaveBeenCalledWith(lab.id);
  expect(document.body.inert).toBe(true);
  expect(fireEvent.keyDown(window, { key: 's', ctrlKey: true })).toBe(false);
  fireEvent.click(target);
  workspaceChanged(lab.id);
  expect(api.SelectWorkspace).toHaveBeenCalledTimes(1);
  expect(replace).not.toHaveBeenCalled();
  await act(async () => request.resolve({ ...state, activeId: lab.id }));
  expect(replace).toHaveBeenCalledExactlyOnceWith('/');
  expect(document.body.inert).toBe(true);
  expect(workspaceStorageKey('teleflow-app-settings')).toBe('teleflow-app-settings');
});

it('ignores the current selection and reopens on a new workspace reported by another client even when the bar is hidden', async () => {
  api.GetWorkspaces.mockResolvedValueOnce({ activeId: active.id, workspaces: [{ ...active, production: false }] });
  await initializeWorkspace();
  render(<I18nProvider><WorkspaceBar /></I18nProvider>);
  workspaceChanged(active.id);
  workspaceChanged({ activeId: lab.id });
  workspaceChanged('');
  expect(replace).not.toHaveBeenCalled();
  workspaceChanged(lab.id);
  expect(replace).toHaveBeenCalledExactlyOnceWith('/');
  expect(document.body.inert).toBe(true);
  expect(api.SelectWorkspace).not.toHaveBeenCalled();
});

it('keeps the original customer and allows retry after a busy rejection or an unconfirmed selection', async () => {
  api.SelectWorkspace.mockRejectedValueOnce(new Error('stop active calls')).mockResolvedValueOnce(state);
  const menu = await openMenu();
  const target = menu.getByRole('menuitemradio', { name: 'Lab' });
  fireEvent.click(target);
  expect(await menu.findByRole('alert')).toHaveTextContent(/Stop calls/);
  expect(document.body.inert).toBe(false);
  fireEvent.click(target);
  expect(await menu.findByText(/Could not switch/)).toBeVisible();
  expect(menu.getByRole('menuitemradio', { name: /Seoul/, checked: true })).toBeVisible();
  expect(replace).not.toHaveBeenCalled();
  expect(document.body.inert).toBe(false);
});

it('blocks switching while scenario edits are unsaved or being saved', async () => {
  const menu = await openMenu();
  const change = menu.getByRole('menuitemradio', { name: 'Lab' });
  const actions = useScenarioStore.getState().actions;
  act(() => actions.setDirty('draft', true));
  expect(menu.getByRole('status')).toHaveTextContent(/Save your scenario/);
  fireEvent.click(change);
  act(() => {
    actions.setDirty('draft', false);
    actions.setSaveStatus('draft', 'saving');
  });
  fireEvent.click(change);
  expect(api.SelectWorkspace).not.toHaveBeenCalled();
  expect(change).toHaveAttribute('aria-disabled', 'true');
  act(() => actions.setSaveStatus('draft', 'saved'));
  expect(change).not.toHaveAttribute('aria-disabled');
});

it('prevents a workspace swap during an unrelated write', async () => {
  const pending = Promise.withResolvers<void>();
  const write = runTransientMutation(['rename'], () => pending.promise);
  const menu = await openMenu();
  try {
    const target = menu.getByRole('menuitemradio', { name: 'Lab' });
    expect(target).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(target);
    expect(api.SelectWorkspace).not.toHaveBeenCalled();
  } finally {
    await act(async () => { pending.resolve(); await write; });
  }
});

it('blocks switching for an idle schedule and an active call, not just when a scenario is running', async () => {
  const menu = await openMenu();
  const change = menu.getByRole('menuitemradio', { name: 'Lab' });
  act(() => useTestSchedule.setState({ active: {
    scenarioId: 'registration', scenarioName: 'Register', loadProfile: [], minutes: 2,
    input: 'REGISTER=200', checks: ['REGISTER=200'], gate: '', digest: 'a'.repeat(64),
    approval: { workspaceId: active.id, flowSha256: 'a'.repeat(64), profileId: 'office', revision: 'office-r1' },
  } }));
  expect(change).toHaveAttribute('aria-disabled', 'true');
  expect(menu.getByRole('status')).toHaveTextContent(/Stop calls/);
  act(() => {
    useTestSchedule.setState({ active: undefined });
    usePhone.setState({ lines: { one: { instanceId: 'one', phase: 'held', peer: '100', sipCallId: 'call', error: '' } } });
  });
  expect(change).toHaveAttribute('aria-disabled', 'true');
  act(() => usePhone.setState({ lines: {} }));
  expect(change).not.toHaveAttribute('aria-disabled');
});

it('requires confirmation before removing the active production guard', async () => {
  const dialog = await openSettings();
  fireEvent.click(dialog.getByRole('button', { name: 'Edit Seoul' }));
  fireEvent.click(dialog.getByRole('switch', { name: 'Production' }));
  const save = dialog.getByRole('button', { name: 'Save' });
  expect(save).toBeDisabled();
  fireEvent.click(dialog.getByRole('checkbox'));
  expect(save).toBeEnabled();
});
