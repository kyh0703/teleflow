import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from 'sonner';
import { getTranslations } from '@/lib/i18n/messages';
import { useFlowEditorController } from '../builder/hooks/use-flow-editor-controller';
import { FlowEditorProvider } from '../builder/store/flow-editor-context';
import { useScenarioStore } from '../store/scenario-store';
import { ScenarioTree } from './scenario-tree';

const api = vi.hoisted(() => ({
  load: vi.fn(), save: vi.fn(), list: vi.fn(), remove: vi.fn(),
  route: { scenarioId: 'lab' as string | null, scenarioName: 'Lab' },
  locale: 'en' as 'en' | 'ko',
}));
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding', () => ({
  LoadScenario: api.load, SaveScenario: api.save, ListScenarios: api.list, DeleteScenario: api.remove,
}));
vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListBuiltInChecks: async () => [],
  ListRegisterProfiles: vi.fn(async () => []),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/features/execution/hooks/use-engine-running-sync', () => ({ useEngineRunningSync: () => undefined }));
vi.mock('@/features/execution/hooks/use-engine-api', () => ({ useEngineApi: () => ({}) }));
vi.mock('../hooks/use-current-flow-scenario', () => ({ useCurrentFlowScenario: () => api.route }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: api.locale, messages: getTranslations(api.locale) }) }));

function flow(timeout: number, role: 'uas' | 'uac' = 'uac') {
  return JSON.stringify({
    nodes: [
      { id: 'pool', type: 'phonePool', position: { x: 0, y: 0 }, data: { template: true, poolRole: role, label: 'Operators' } },
      { id: 'step', type: role === 'uac' ? 'command' : 'event', position: { x: 300, y: 0 }, data: {
        ...(role === 'uac' ? { command: 'MakeCall' } : { event: 'Incoming' }), timeout,
      } },
    ],
    edges: [{ id: 'pool-step', source: 'pool', target: 'step' }],
  });
}

let saved: string;
const entries = new Map<string, string>();
const storage = {
  getItem: (key: string) => entries.get(key) ?? null,
  setItem: (key: string, value: string) => { entries.set(key, value); },
  removeItem: (key: string) => { entries.delete(key); },
};
const persisted = () => [...entries.values()].join('');

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', storage);
  entries.clear();
  saved = flow(7000);
  api.route.scenarioId = 'lab';
  api.locale = 'en';
  const row = { id: 'lab', name: 'Lab', project_id: 'local', created_at: '2026-04-01T00:00:00Z', updated_at: '2026-04-01T01:00:00Z' };
  api.list.mockResolvedValue([row]);
  api.load.mockImplementation(async () => ({ ...row, flow_data: saved }));
  api.save.mockImplementation(async (_id, next) => { saved = next; });
  useScenarioStore.getState().actions.clearScenarioSession('lab');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openEditor() {
  const editor = renderHook(useFlowEditorController);
  await waitFor(() => expect(editor.result.current.loadedScenarioId).toBe('lab'));
  return editor;
}

async function openHistory() {
  render(<FlowEditorProvider><ScenarioTree /></FlowEditorProvider>);
  fireEvent.pointerDown(await screen.findByRole('button', { name: 'More actions: Lab' }), { button: 0 });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Version history' }));
  return within(await screen.findByRole('dialog', { name: 'Version history' }));
}

describe('Scenario version history', () => {
  it('archives the original and the successful autosave, not intermediate edits or rejected saves', async () => {
    const { result } = await openEditor();
    vi.useFakeTimers();
    act(() => result.current.actions.updateNodeData('step', { timeout: 8123 }));
    act(() => result.current.actions.updateNodeData('step', { timeout: 9412 }));
    expect(persisted()).not.toContain('"timeout":9412');
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(persisted()).toContain('"timeout":7000');
    expect(persisted()).toContain('"timeout":9412');
    expect(persisted()).not.toContain('"timeout":8123');
    const previous = persisted();
    api.save.mockRejectedValueOnce(new Error('Failed to write'));
    act(() => result.current.actions.updateNodeData('step', { timeout: 5812 }));
    await act(async () => { await expect(result.current.actions.saveNow()).rejects.toThrow('Failed to write'); });
    expect(persisted()).toBe(previous);
  });

  it('does not clear later edits when an older save finishes', async () => {
    const { result } = await openEditor();
    const pending = Promise.withResolvers<void>();
    api.save.mockImplementationOnce(async (_id, next) => { await pending.promise; saved = next; });
    act(() => result.current.actions.updateNodeData('step', { timeout: 8000 }));
    let first!: Promise<void>;
    act(() => { first = result.current.actions.saveNow(); });
    act(() => result.current.actions.updateNodeData('step', { timeout: 9000 }));
    await act(async () => { pending.resolve(); await first; });
    expect(useScenarioStore.getState().dirtyByScenarioId.lab).toBe(true);
    await act(() => result.current.actions.saveNow());
    expect(JSON.parse(saved).nodes[1].data.timeout).toBe(9000);
  });

  it('keeps phone profile credentials out of history while restoring other current private inputs', async () => {
    const source = JSON.parse(flow(7000));
    source.nodes[0] = { id: 'pool', type: 'phone', position: { x: 0, y: 0 }, data: {
      dn: '1234', register: true, registerAuth: true, authId: 'private-login', authPassword: 'private-old',
      pbxHost: 'pbx.test', tlsKeyFile: '/private-key.pem', dnAccounts: [{ password: 'private-account' }],
      valuesCsv: 'id,password\\n1,private-csv', nested: { token: 'private-token' },
    } };
    source.nodes[1].data.sipHeaders = [{ name: 'X-Custom', value: 'private-header' }];
    source.nodes[1].data.editorNote = 'Authorization: Bearer private-note';
    source.edges[0].data = { branchType: 'success', secret: 'private-edge' };
    saved = JSON.stringify(source);
    const { result, unmount } = await openEditor();
    act(() => {
      result.current.actions.updateNodeData('step', { timeout: 9500, sipHeaders: [{ name: 'Authorization', value: 'Bearer private-current' }] });
    });
    await act(() => result.current.actions.saveNow());
    unmount();
    expect(persisted()).toContain('"timeout":9500');
    expect(persisted()).not.toContain('private-');
    const dialog = await openHistory();
    await dialog.findByText('7000 ms');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('private-');
    fireEvent.click(dialog.getByRole('button', { name: 'Restore this version' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save as new version' }));
    await waitFor(() => expect(JSON.parse(saved).nodes[1].data.timeout).toBe(7000));
    expect(JSON.parse(saved).nodes[0].data).not.toHaveProperty('authId');
    expect(JSON.parse(saved).nodes[0].data).not.toHaveProperty('authPassword');
    expect(JSON.parse(saved).nodes[0].data.tlsKeyFile).toBe('/private-key.pem');
    expect(JSON.parse(saved).nodes[0].data.dnAccounts).toEqual([{ password: 'private-account' }]);
    expect(JSON.parse(saved).nodes[0].data.valuesCsv).toBe('id,password\\n1,private-csv');
    expect(JSON.parse(saved).nodes[1].data.sipHeaders).toEqual([{ name: 'Authorization', value: 'Bearer private-current' }]);
    expect(persisted()).not.toContain('private-');
  });

  it('shows the affected failure path and removed step from the Korean library preview', async () => {
    const { result, unmount } = await openEditor();
    act(() => result.current.actions.addElements([
      { id: 'cancel', type: 'command', position: { x: 550, y: 100 }, data: { command: 'Cancel' } },
    ], [{ id: 'step-cancel', source: 'step', target: 'cancel', sourceHandle: 'failure', data: { branchType: 'failure' } }]));
    await act(() => result.current.actions.saveNow());
    unmount();
    api.route.scenarioId = null;
    api.locale = 'ko';
    render(<ScenarioTree library />);
    fireEvent.click(await screen.findByRole('button', { name: 'Lab' }));
    fireEvent.click(await screen.findByRole('button', { name: '버전 기록' }));
    const dialog = within(await screen.findByRole('dialog', { name: '버전 기록' }));
    expect(await dialog.findByText('MakeCall → Cancel')).toBeVisible();
    expect(dialog.getByText('실패 시')).toBeVisible();
    expect(dialog.getByText('삭제 2')).toBeVisible();
  });

  it('does not overwrite a newer saved graph even when the update timestamp has not changed', async () => {
    const { result, unmount } = await openEditor();
    act(() => result.current.actions.updateNodeData('step', { timeout: 8500 }));
    await act(() => result.current.actions.saveNow());
    unmount();
    const dialog = await openHistory();
    fireEvent.click(await dialog.findByRole('button', { name: 'Restore this version' }));
    saved = flow(3210);
    fireEvent.click(dialog.getByRole('button', { name: 'Save as new version' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent(/changed/i);
    expect(JSON.parse(saved).nodes[1].data.timeout).toBe(3210);
  });

  it('keeps editor saves successful but prevents an unarchivable restore when storage is full', async () => {
    render(<Toaster />);
    const { result, unmount } = await openEditor();
    act(() => result.current.actions.updateNodeData('step', { timeout: 8100 }));
    await act(() => result.current.actions.saveNow());
    vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    act(() => result.current.actions.updateNodeData('step', { timeout: 9400 }));
    await act(() => result.current.actions.saveNow());
    expect(useScenarioStore.getState().saveStatusByScenarioId.lab).toBe('saved');
    expect(await screen.findByText(/version history was not updated/i)).toBeVisible();
    unmount();
    const dialog = await openHistory();
    fireEvent.click(await dialog.findByRole('button', { name: 'Restore this version' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save as new version' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent(/storage/i);
    expect(JSON.parse(saved).nodes[1].data.timeout).toBe(9400);
  });

  it.each(['uac', 'uas'] as const)('compares and restores the %s template only after confirmation, preserving both versions', async role => {
    saved = flow(7000, role);
    const { result, unmount } = await openEditor();
    act(() => result.current.actions.updateNodeData('step', { timeout: 8500 }));
    await act(() => result.current.actions.saveNow());
    unmount();
    const dialog = await openHistory();
    expect(await dialog.findByText('7000 ms')).toBeVisible();
    expect(dialog.getByText('8500 ms')).toBeVisible();
    fireEvent.click(dialog.getByRole('button', { name: 'Restore this version' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(JSON.parse(saved).nodes[1].data.timeout).toBe(8500);
    fireEvent.click(dialog.getByRole('button', { name: 'Restore this version' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save as new version' }));
    await waitFor(() => expect(JSON.parse(saved).nodes[1].data.timeout).toBe(7000));
    const restored = JSON.parse(saved);
    expect(restored.nodes[0].data).toEqual({ template: true, poolRole: role, label: 'Operators' });
    expect(restored.nodes[1].data).not.toHaveProperty('number');
    expect(restored.edges[0]).toMatchObject({ source: 'pool', target: 'step' });
    expect(persisted()).toContain('"timeout":8500');
    expect(persisted()).toContain('"restoredFrom":1');
  });
});
