import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as WailsRuntime from '@wailsio/runtime';
import { pinRegisterProfile, setDefaultRegisterProfile } from '@/features/register-profiles/overlay-store';
import type { RegisterProfile } from '@/features/register-profiles/types';
import type * as AppSettingsStore from '@/features/settings/store/app-settings-store';
import { I18nProvider } from '@/lib/i18n/provider';
import { useSuiteRunStore } from '../store/suite-run-store';
import { SuiteMonitor } from './suite-monitor';

const mocks = vi.hoisted(() => ({
  loadScenario: vi.fn(),
  listRegisterProfiles: vi.fn(),
  persist: vi.fn(),
  run: vi.fn(),
  listener: undefined as undefined | ((event: { data: unknown }) => void),
}));

vi.mock('../hooks/use-scenario-api', () => ({
  useScenarioApi: () => ({ loadScenario: mocks.loadScenario }),
}));
vi.mock('@/features/scenario/hooks/use-persist-flow-session', () => ({
  usePersistFlowSession: () => mocks.persist,
}));
vi.mock('@/features/settings/store/app-settings-store', async (original) => ({
  ...await original<typeof AppSettingsStore>(),
  usePbxInstances: () => [],
}));
vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  GetWorkspaces: async () => ({ activeId: 'default', workspaces: [{ id: 'default', name: 'Default', production: false }] }),
  ListRegisterProfiles: mocks.listRegisterProfiles,
}));
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  RunScenarioTestSuite: mocks.run,
  StopScenarioTestSuite: vi.fn(),
}));
vi.mock('@wailsio/runtime', async (original) => ({
  ...await original<typeof WailsRuntime>(),
  Events: { On: (_name: string, listener: typeof mocks.listener) => {
    mocks.listener = listener;
    return () => { mocks.listener = undefined; };
  } },
}));

const stored = new Map<string, string>();
const storedDigests: Record<string, string> = { alpha: 'a'.repeat(64), beta: 'b'.repeat(64), gamma: 'c'.repeat(64) };
const previousApproval = { workspaceId: 'default', flowSha256: 'f'.repeat(64), profileId: 'office', revision: 'office-r1' };

function registerProfile(id: string, revision: string): RegisterProfile {
  return { id, revision, name: id, interval: 0, hasDefault: true, defaultAuthId: '', dnCount: 0 };
}

beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  useSuiteRunStore.setState({
    run: {
      id: 'previous-suite',
      savedSuiteId: '',
      scenarios: [{ id: 'alpha', name: 'Alpha' }, { id: 'beta', name: 'Beta' }, { id: 'gamma', name: 'Gamma' }],
      items: [
        { scenarioId: 'alpha', expectations: ['INVITE=200'], gate: '', registerApproval: previousApproval },
        { scenarioId: 'beta', expectations: ['REGISTER=200'], gate: '', localOnly: true },
        { scenarioId: 'gamma', expectations: ['BYE=200'], gate: 'asr>=99', registerApproval: previousApproval },
      ],
      steps: [{ scenarioId: 'alpha', state: 'passed' }, { scenarioId: 'beta', state: 'passed' }, { scenarioId: 'gamma', state: 'passed' }],
      phase: 'complete',
    },
    error: '',
  });
  mocks.loadScenario.mockReset().mockImplementation(async (id: string) => ({
    id,
    name: id,
    flow_data: JSON.stringify({ nodes: [], edges: [] }),
    flow_sha256: storedDigests[id],
  }));
  mocks.listRegisterProfiles.mockReset().mockResolvedValue([]);
  mocks.persist.mockReset().mockResolvedValue(true);
  mocks.run.mockReset().mockImplementation(async (suiteId: string) => ({
    suiteId,
    stopped: false,
    results: [{ scenarioId: 'alpha', state: 'passed' }, { scenarioId: 'beta', state: 'passed' }, { scenarioId: 'gamma', state: 'passed' }],
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('reruns with approvals rebuilt from the stored scenarios and the profiles applied now, not the previous approvals', async () => {
  mocks.listRegisterProfiles.mockResolvedValue([registerProfile('office', 'office-r2'), registerProfile('uat', 'uat-r4')]);
  setDefaultRegisterProfile('office');
  pinRegisterProfile('alpha', 'uat');
  pinRegisterProfile('beta', 'uat');
  render(<I18nProvider><SuiteMonitor onBack={() => {}} /></I18nProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'Run again' }));

  await waitFor(() => expect(mocks.run).toHaveBeenCalledExactlyOnceWith(expect.any(String), [
    {
      scenarioId: 'alpha', expectations: ['INVITE=200'], gate: '',
      registerApproval: { workspaceId: 'default', flowSha256: 'a'.repeat(64), profileId: 'uat', revision: 'uat-r4' },
    },
    { scenarioId: 'beta', expectations: ['REGISTER=200'], gate: '', localOnly: true },
    {
      scenarioId: 'gamma', expectations: ['BYE=200'], gate: 'asr>=99',
      registerApproval: { workspaceId: 'default', flowSha256: 'c'.repeat(64), profileId: 'office', revision: 'office-r2' },
    },
  ]));
  expect(mocks.run.mock.calls[0][1][1]).not.toHaveProperty('registerApproval');
  expect(mocks.persist).toHaveBeenCalledTimes(1);
  expect(await screen.findByText('Suite complete')).toBeVisible();
});

it('drops the previous approvals on a rerun when no profile applies any more', async () => {
  mocks.listRegisterProfiles.mockResolvedValue([registerProfile('office', 'office-r2'), registerProfile('uat', 'uat-r4')]);
  render(<I18nProvider><SuiteMonitor onBack={() => {}} /></I18nProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'Run again' }));

  await waitFor(() => expect(mocks.run).toHaveBeenCalledExactlyOnceWith(expect.any(String), [
    { scenarioId: 'alpha', expectations: ['INVITE=200'], gate: '' },
    { scenarioId: 'beta', expectations: ['REGISTER=200'], gate: '', localOnly: true },
    { scenarioId: 'gamma', expectations: ['BYE=200'], gate: 'asr>=99' },
  ]));
  for (const item of mocks.run.mock.calls[0][1]) expect(item).not.toHaveProperty('registerApproval');
});
