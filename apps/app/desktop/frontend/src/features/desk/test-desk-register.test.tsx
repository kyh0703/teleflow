import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type * as Router from '@tanstack/react-router';
import type * as Runtime from '@wailsio/runtime';
import type { Node } from '@xyflow/react';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { pinRegisterProfile, setDefaultRegisterProfile } from '@/features/register-profiles/overlay-store';
import type * as SettingsStore from '@/features/settings/store/app-settings-store';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { Result } from '../../../bindings/teleflow/internal/app/execution/sipcheck/models';
import { Outcome } from '../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { compose, defaults } from './plan';
import { useDeskSession } from './session';
import { TestDesk } from './test-desk';

const engine = vi.hoisted(() => ({ run: vi.fn(), preflight: vi.fn() }));
const vault = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));
const library = vi.hoisted(() => ({ list: vi.fn(), load: vi.fn() }));
const chip = vi.hoisted(() => ({ scenarioIds: [] as (string | undefined)[] }));
const pbx = vi.hoisted(() => [
  { id: 'lab', name: 'Lab', host: '127.0.0.1', port: '5060', transport: 'UDP' as const, registerInterval: '300' },
]);

vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  RunDeskTest: engine.run,
  PreflightDesk: engine.preflight,
}));
vi.mock('../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRegisterProfiles: vault.list,
  GetRegisterProfile: vault.get,
}));
vi.mock('@wailsio/runtime', async (original) => {
  const runtime = await original<typeof Runtime>();
  return { ...runtime, Events: { ...runtime.Events, On: () => () => {}, Off: () => {} } };
});
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof Router>()),
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock('@/features/register-profiles/components/profile-chip', () => ({
  ProfileChip: ({ scenarioId }: { scenarioId?: string }) => {
    chip.scenarioIds.push(scenarioId);
    return null;
  },
}));
vi.mock('./configuration-library', () => ({
  ConfigurationLibrary: () => null,
  useConfigurations: () => ({ current: '', entries: [], save: vi.fn(), setCurrent: vi.fn() }),
}));
vi.mock('@/features/soak/soak-panel', () => ({ SoakPanel: () => null, useSoakActive: () => false }));
vi.mock('@/features/phone/phone-workspace', () => ({ PhoneWorkspace: () => null }));
vi.mock('@/features/scenario/components/suite-monitor', () => ({ SuiteMonitor: () => null }));
vi.mock('@/features/scenario/store/suite-run-store', () => ({
  suiteRunPending: () => false,
  useSuiteRunStore: (select: (state: { run: null }) => unknown) => select({ run: null }),
}));
vi.mock('@/features/scenario/components/scenario-inspector', () => ({ RouteSummary: () => null }));
vi.mock('@/features/execution/hooks/use-built-in-checks', () => ({ useBuiltInChecks: () => new Map() }));
vi.mock('@/features/execution/hooks/use-test-schedule', () => ({
  testWorkKey: ['scenario-test'],
  useTestSchedule: () => false,
  executeTestRun: (_source: string, _scenarioId: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/features/workspaces/initialize', () => ({
  workspaceQuery: {
    queryKey: ['workspace'],
    queryFn: async () => ({ activeId: 'lab', workspaces: [{ id: 'lab', name: 'Lab', production: false }] }),
  },
}));
vi.mock('@/features/settings/store/app-settings-store', async (original) => ({
  ...(await original<typeof SettingsStore>()),
  usePbxInstances: () => pbx,
}));
vi.mock('@/features/scenario/hooks/use-scenario-api', () => ({
  useScenarioApi: () => ({ listScenarios: library.list, loadScenario: library.load }),
}));

const lab = { id: 'lab', revision: 'r1', name: 'Lab A', interval: 0, hasDefault: false, defaultAuthId: '', dnCount: 200 };
const ranges = [
  { startDn: '4000', endDn: '4099' },
  { startDn: '5000', endDn: '5099' },
];
const stored = new Map<string, string>();

async function sha256(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function renderDesk() {
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <TestDesk />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

async function openReview() {
  const review = within(await screen.findByRole('dialog'));
  await waitFor(() => expect(review.getByRole('button', { name: 'Confirm and run' })).toBeEnabled());
  expect(document.querySelector('input[type="password"], input[type="file"]')).toBeNull();
  return review;
}

async function confirmRun() {
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and run' }));
  await waitFor(() => expect(engine.run).toHaveBeenCalledTimes(1));
  const [, flow, , , approval] = engine.run.mock.calls[0];
  const sent: { nodes: Node[] } = JSON.parse(flow);
  const pools = sent.nodes.filter((node) => node.type === 'phonePool');
  return { flow: String(flow), pools, approval };
}

beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  chip.scenarioIds.length = 0;
  engine.run.mockReset().mockResolvedValue(new Outcome({ result: new Result({ execution: 'stopped' }) }));
  engine.preflight.mockReset().mockResolvedValue({ access: 'allowed', limitFD: 512, availableFD: 490 });
  vault.list.mockReset().mockResolvedValue([]);
  vault.get.mockReset();
  library.list.mockReset().mockResolvedValue([]);
  library.load.mockReset();
  useDeskSession.setState({ run: undefined, error: undefined });
  useExecutionStore.setState(useExecutionStore.getInitialState(), true);
});

afterEach(() => vi.unstubAllGlobals());

it('registers a quick group with auth on because the workspace has a profile, sending the flag and the approval only', async () => {
  vault.list.mockResolvedValue([lab]);
  vault.get.mockResolvedValue({ ...lab, accounts: [], ranges });
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Quick test' }));
  expect(await within(screen.getByRole('button', { name: /Caller group/ })).findByText('Auth')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Registration/ }));
  expect(within(screen.getByRole('button', { name: /Registration group/ })).getByText('Auth')).toBeVisible();
  expect(document.querySelector('input[type="password"], input[type="file"]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Start registration' }));

  const review = await openReview();
  expect(review.getByRole('region', { name: 'Preflight' })).toHaveTextContent(/Lab A.*100 DNs/);
  const { flow, pools, approval } = await confirmRun();
  expect(pools.map((pool) => [pool.data.startDn, pool.data.endDn, pool.data.registerAuth])).toEqual([['4000', '4099', true]]);
  expect(flow).not.toMatch(/authPassword|dnAccounts|password/i);
  expect(approval).toEqual({ workspaceId: 'lab', flowSha256: await sha256(flow), profileId: 'lab', revision: 'r1' });
  expect(chip.scenarioIds.every((scenarioId) => scenarioId === undefined)).toBe(true);
  expect(chip.scenarioIds.length).toBeGreaterThan(0);
});

it('leaves auth off for a quick group in a workspace without profiles and starts without an approval', async () => {
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Quick test' }));
  fireEvent.click(screen.getByRole('button', { name: /Registration/ }));
  await waitFor(() => expect(vault.list).toHaveBeenCalled());
  expect(within(screen.getByRole('button', { name: /Registration group/ })).queryByText('Auth')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Start registration' }));

  const review = await openReview();
  expect(review.getByRole('region', { name: 'Preflight' })).not.toHaveTextContent('REGISTER profile');
  const { flow, pools, approval } = await confirmRun();
  expect(pools.map((pool) => pool.data.registerAuth)).toEqual([false]);
  expect(flow).not.toMatch(/authPassword|dnAccounts|password/i);
  expect(approval).toBeNull();
});

it('runs a saved scenario under the profile pinned to it while the header chip keeps showing the workspace default', async () => {
  const uat = { ...lab, id: 'uat', revision: 'u7', name: 'UAT' };
  vault.list.mockResolvedValue([lab, uat]);
  vault.get.mockImplementation(async (_workspace: string, id: string) => ({
    ...(id === 'uat' ? uat : lab), accounts: [], ranges: id === 'uat' ? ranges : [],
  }));
  setDefaultRegisterProfile('lab');
  pinRegisterProfile('scenario-1', 'uat');
  library.list.mockResolvedValue([{ id: 'scenario-1', name: 'Alpha', project_id: 'p', updated_at: 1 }]);
  library.load.mockResolvedValue({
    id: 'scenario-1', name: 'Alpha', flow_data: JSON.stringify(compose(defaults('register', true), pbx[0])),
  });
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Alpha' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Start test' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Start test' }));

  const review = await openReview();
  expect(review.getByRole('region', { name: 'Preflight' })).toHaveTextContent('UAT');
  const { flow, pools, approval } = await confirmRun();
  expect(pools.map((pool) => pool.data.registerAuth)).toEqual([true]);
  expect(approval).toEqual({ workspaceId: 'lab', flowSha256: await sha256(flow), profileId: 'uat', revision: 'u7' });
  expect(chip.scenarioIds.every((scenarioId) => scenarioId === undefined)).toBe(true);
});
