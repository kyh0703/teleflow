import { afterEach, expect, it, vi } from 'vitest';

const getWorkspaces = vi.hoisted(() => vi.fn());
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({ GetWorkspaces: getWorkspaces }));

const customer = 'ad9ae58e-46da-463b-802d-218aba4c157e';
const secondCustomer = '5fb3e5d6-e9b1-422d-816e-f8f028339acf';
const workspaces = [
  { id: 'default', name: 'Main', production: false },
  { id: customer, name: 'Seoul', production: true },
  { id: secondCustomer, name: 'Busan', production: false },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function launch(activeId: string) {
  vi.resetModules();
  getWorkspaces.mockResolvedValueOnce({ activeId, workspaces });
  const { initializeWorkspace } = await import('./initialize');
  await initializeWorkspace();
  const { useAppSettingsStore } = await import('@/features/settings/store/app-settings-store');
  const { useWorkspacePanelStore } = await import('@/layouts/store/workspace-panel-store');
  const suites = await import('@/features/scenario/components/suite-storage');
  return { settings: useAppSettingsStore.getState, panel: useWorkspacePanelStore.getState, suites };
}

it('isolates PBX, favorites and saved suite history on the first read after switching workspaces', async () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  data.set('teleflow-app-settings', JSON.stringify({ version: 0, state: { pbxHost: 'legacy.test' } }));
  const original = await launch('default');
  expect(original.settings().pbxInstances[0].host).toBe('legacy.test');
  original.panel().actions.setScenarioFavorite('shared-id', true);
  original.panel().actions.setLastOpenedScenario('shared-id', 'Private');
  original.suites.storeSavedSuites([{ id: 'suite', name: 'Private', selection: [
    { id: 'shared-id', name: 'Private', enabled: true, expectations: 'INVITE=200', gate: '' },
  ] }]);
  original.suites.recordSuiteRun('suite', {
    suiteId: 'first', stopped: false, results: [{ scenarioId: 'shared-id', state: 'passed' }],
  }, [{ scenarioId: 'shared-id', expectations: ['INVITE=200'], gate: '' }], [{ name: 'Private' }]);

  const separate = await launch(customer);
  expect(separate.settings().pbxInstances).toEqual([]);
  expect(separate.panel().favoriteScenarioIds).toEqual([]);
  expect(separate.panel().lastOpenedScenarioName).toBeNull();
  expect(separate.suites.loadSavedSuites()).toEqual([]);
  expect(separate.suites.loadSuiteRuns('suite')).toEqual([]);
  separate.settings().actions.addPbxInstance({ host: 'seoul.test' });
  separate.panel().actions.setScenarioFavorite('other-id', true);
  separate.suites.storeSavedSuites([]);

  const second = await launch(secondCustomer);
  expect(second.settings().pbxInstances).toEqual([]);
  expect(second.panel().favoriteScenarioIds).toEqual([]);
  second.settings().actions.addPbxInstance({ host: 'busan.test' });

  const returned = await launch('default');
  expect(returned.settings().pbxInstances[0].host).toBe('legacy.test');
  expect(returned.panel().favoriteScenarioIds).toEqual(['shared-id']);
  expect(returned.suites.loadSavedSuites()[0].name).toBe('Private');
  expect(returned.suites.loadSuiteRuns('suite')[0].id).toBe('first');
  expect((await launch(customer)).settings().pbxInstances[0].host).toBe('seoul.test');
});

it('refuses to expose legacy keys while the active identity is missing or unknown', async () => {
  vi.resetModules();
  const { initializeWorkspace } = await import('./initialize');
  const { workspaceStorageKey } = await import('./storage');
  expect(() => workspaceStorageKey('teleflow-app-settings')).toThrow();
  getWorkspaces.mockResolvedValueOnce({ activeId: 'missing', workspaces });
  await expect(initializeWorkspace()).rejects.toThrow();
  expect(() => workspaceStorageKey('teleflow-app-settings')).toThrow();
});
