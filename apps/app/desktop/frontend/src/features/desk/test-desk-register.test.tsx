import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import type * as Router from '@tanstack/react-router';
import type * as Runtime from '@wailsio/runtime';
import type { Node } from '@xyflow/react';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { createPoolStarter } from '@/features/scenario/builder/lib/pool-starter';
import type * as SettingsStore from '@/features/settings/store/app-settings-store';
import { I18nProvider } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { Result } from '../../../bindings/teleflow/internal/app/execution/sipcheck/models';
import { Outcome } from '../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { decodeBook, packFlow, type Configuration } from './configurations';
import { compose, defaults, setupSchema } from './plan';
import { useDeskSession } from './session';
import { TestDesk } from './test-desk';

const engine = vi.hoisted(() => ({ run: vi.fn(), preflight: vi.fn() }));
const vault = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), selection: vi.fn() }));
const library = vi.hoisted(() => ({ list: vi.fn(), load: vi.fn() }));
const book = vi.hoisted(() => ({ entries: [] as Configuration[], save: vi.fn() }));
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
  GetRegisterSelection: vault.selection,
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
  ProfileChip: ({ scenarioId, enabled, onEnabledChange }: {
    scenarioId: string;
    enabled: boolean;
    onEnabledChange?: (enabled: boolean) => void;
  }) => (
    <button type="button" disabled={!onEnabledChange} onClick={() => onEnabledChange?.(!enabled)}>
      {`REGISTER · ${scenarioId} · ${enabled ? 'on' : 'off'}`}
    </button>
  ),
}));
vi.mock('./configuration-library', () => ({
  ConfigurationLibrary: ({ onSelect }: { onSelect: (item: Configuration) => void }) =>
    book.entries.map((item) => (
      <button key={item.name} type="button" onClick={() => onSelect(item)}>
        {`Open ${item.name}`}
      </button>
    )),
  useConfigurations: () => ({ current: '', entries: book.entries, save: book.save, setCurrent: vi.fn() }),
}));
vi.mock('@/features/soak/soak-panel', () => ({ SoakPanel: () => null, useSoakActive: () => false }));
vi.mock('@/features/phone/phone-workspace', () => ({ PhoneWorkspace: () => null }));
vi.mock('@/features/scenario/components/suite-monitor', () => ({ SuiteMonitor: () => null }));
vi.mock('@/features/scenario/store/suite-run-store', () => ({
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

const lab = { id: 'lab', revision: 'r1', name: 'Lab A', hasDefault: false, defaultAuthId: '', dnCount: 200 };
const uat = { ...lab, id: 'uat', revision: 'u7', name: 'UAT' };
const ranges = [
  { startDn: '4000', endDn: '4099', hasPassword: true },
  { startDn: '5000', endDn: '5099', hasPassword: true },
];
const alpha = { id: 'scenario-1', name: 'Alpha', project_id: 'p', updated_at: 1 };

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

function saveScenario(flow: unknown) {
  library.list.mockResolvedValue([alpha]);
  library.load.mockResolvedValue({ ...alpha, flow_data: JSON.stringify(flow) });
}

const chip = () => screen.queryByRole('button', { name: /^REGISTER · / });

async function confirmRun(action = 'Confirm and run') {
  const review = within(await screen.findByRole('dialog'));
  await waitFor(() => expect(review.getByRole('button', { name: action })).toBeEnabled());
  expect(document.querySelector('input[type="password"], input[type="file"]')).toBeNull();
  const preflight = review.getByRole('region', { name: 'Preflight' }).textContent;
  fireEvent.click(review.getByRole('button', { name: action }));
  await waitFor(() => expect(engine.run).toHaveBeenCalledTimes(1));
  const [, flow, , , approval] = engine.run.mock.calls[0];
  const sent: { nodes: Node[] } = JSON.parse(flow);
  const pools = sent.nodes.filter((node) => node.type === 'phonePool');
  return { flow: String(flow), pools, approval, preflight };
}

beforeEach(() => {
  book.entries = [];
  book.save.mockReset();
  engine.run.mockReset().mockResolvedValue(new Outcome({ result: new Result({ execution: 'stopped' }) }));
  engine.preflight.mockReset().mockResolvedValue({ access: 'allowed', limitFD: 512, availableFD: 490 });
  vault.list.mockReset().mockResolvedValue([]);
  vault.get.mockReset().mockImplementation(async (_workspace: string, id: string) => ({
    ...(id === 'uat' ? uat : lab), defaultHasPassword: false, accounts: [], ranges,
  }));
  vault.selection.mockReset().mockResolvedValue({ defaultProfileId: '', pins: {} });
  library.list.mockReset().mockResolvedValue([]);
  library.load.mockReset();
  useDeskSession.setState({ run: undefined, error: undefined });
  useExecutionStore.setState(useExecutionStore.getInitialState(), true);
});

it('registers a quick group with auth on because the workspace has a profile, sending the flag and the approval only', async () => {
  vault.list.mockResolvedValue([lab]);
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Quick test' }));
  await waitFor(() => expect(chip()).toHaveTextContent('REGISTER · desk · on'));
  expect(chip()).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: /Registration/ }));
  expect(screen.getByRole('button', { name: /Registration group/ })).toHaveTextContent(/100 lines$/);
  fireEvent.click(screen.getByRole('button', { name: 'Start registration' }));

  const { flow, pools, approval, preflight } = await confirmRun();
  expect(preflight).toMatch(/Lab A.*100 DNs/);
  expect(pools.map((pool) => [pool.data.startDn, pool.data.endDn, pool.data.registerAuth])).toEqual([['4000', '4099', true]]);
  expect(flow).not.toMatch(/authPassword|dnAccounts|password/i);
  expect(approval).toEqual({ workspaceId: 'lab', flowSha256: await sha256(flow), profileId: 'lab', revision: 'r1' });
});

it('turns auth off for every group from the chip, drops the profile row and saves the choice with the setup', async () => {
  vault.list.mockResolvedValue([lab]);
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Quick test' }));
  fireEvent.click(screen.getByRole('button', { name: /Single call/ }));
  await waitFor(() => expect(chip()).toHaveTextContent('REGISTER · desk · on'));
  fireEvent.click(screen.getByRole('button', { name: 'REGISTER · desk · on' }));
  expect(chip()).toHaveTextContent('REGISTER · desk · off');
  fireEvent.click(screen.getByRole('button', { name: /Concurrent calls/ }));
  fireEvent.click(screen.getByRole('button', { name: /Single call/ }));
  expect(chip()).toHaveTextContent('REGISTER · desk · off');
  fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));
  expect(book.save.mock.calls[0][0]).toMatchObject({ kind: 'quick', registerAuth: false });
  fireEvent.click(screen.getByRole('button', { name: 'Start test' }));

  const { pools, preflight } = await confirmRun('Register lines');
  expect(preflight).not.toMatch(/REGISTER profile/);
  expect(pools.map((pool) => [pool.data.startDn, pool.data.registerAuth])).toEqual([['4000', false], ['5000', false]]);
  expect(vault.get).not.toHaveBeenCalled();
});

it('leaves auth off for a quick group in a workspace without profiles and starts without an approval', async () => {
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Quick test' }));
  fireEvent.click(screen.getByRole('button', { name: /Registration/ }));
  await waitFor(() => expect(vault.list).toHaveBeenCalled());
  expect(chip()).toHaveTextContent('REGISTER · desk · off');
  fireEvent.click(screen.getByRole('button', { name: 'Start registration' }));

  const { flow, pools, approval, preflight } = await confirmRun();
  expect(preflight).not.toMatch(/REGISTER profile/);
  expect(pools.map((pool) => pool.data.registerAuth)).toEqual([false]);
  expect(flow).not.toMatch(/authPassword|dnAccounts|password/i);
  expect(approval).toBeNull();
});

it('shows a saved scenario under its own REGISTER state and runs it with the profile chosen for that scenario', async () => {
  vault.list.mockResolvedValue([lab, uat]);
  vault.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { 'scenario-1': 'uat', desk: 'lab' } });
  saveScenario(compose(defaults('register'), pbx[0], true));
  renderDesk();
  expect(chip()).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Alpha' }));
  await waitFor(() => expect(chip()).toHaveTextContent('REGISTER · scenario-1 · on'));
  expect(chip()).toBeDisabled();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Start test' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Start test' }));

  const { flow, pools, approval, preflight } = await confirmRun();
  expect(preflight).toMatch(/UAT/);
  expect(pools.map((pool) => pool.data.registerAuth)).toEqual([true]);
  expect(approval).toEqual({ workspaceId: 'lab', flowSha256: await sha256(flow), profileId: 'uat', revision: 'u7' });
});

it('reports that a saved scenario registers without auth and offers no switch, whatever the desk setting is', async () => {
  vault.list.mockResolvedValue([lab]);
  saveScenario(compose(defaults('register'), pbx[0], false));
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Alpha' }));
  await waitFor(() => expect(chip()).toHaveTextContent('REGISTER · scenario-1 · off'));
  expect(chip()).toBeDisabled();
});

it('hides the chip where it has no effect: nothing registers, soak and failover', async () => {
  vault.list.mockResolvedValue([lab]);
  const flow = compose(defaults('register'), pbx[0], true);
  flow.nodes[0].data.register = false;
  saveScenario(flow);
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Alpha' }));
  await waitFor(() => expect(library.load).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  expect(chip()).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Quick test' }));
  await waitFor(() => expect(chip()).toHaveTextContent('REGISTER · desk · on'));
  fireEvent.click(screen.getByRole('button', { name: /Soak test/ }));
  expect(chip()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Failover/ }));
  expect(chip()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Concurrent calls/ }));
  expect(chip()).toHaveTextContent('REGISTER · desk · on');
});

it('runs a role template under the desk setting and the profile chosen on the desk', async () => {
  vault.list.mockResolvedValue([lab, uat]);
  vault.selection.mockResolvedValue({ defaultProfileId: 'lab', pins: { desk: 'uat', 'scenario-1': 'lab' } });
  saveScenario(createPoolStarter('uas', undefined, [], 'en'));
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Alpha' }));
  fireEvent.change(await screen.findByLabelText('Start DN'), { target: { value: '5000' } });
  await waitFor(() => expect(chip()).toHaveTextContent('REGISTER · desk · on'));
  expect(chip()).toBeEnabled();
  expect(screen.getAllByRole('switch')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Review run' }));

  const { flow, pools, approval, preflight } = await confirmRun();
  expect(preflight).toMatch(/UAT/);
  expect(pools.map((pool) => [pool.data.startDn, pool.data.registerAuth])).toEqual([['5000', true]]);
  expect(approval).toEqual({ workspaceId: 'lab', flowSha256: await sha256(flow), profileId: 'uat', revision: 'u7' });
});

it('opens a quick setup saved with per-group auth flags under the one desk setting it implies', async () => {
  vault.list.mockResolvedValue([lab]);
  const plan = { ...setupSchema.parse(defaults('register')), profileId: 'lab' };
  book.entries = decodeBook(JSON.stringify([
    { name: 'Plain', plan: { ...plan, requireCaller: false, requireReceiver: false } },
    { name: 'Secured', plan: { ...plan, requireCaller: false, requireReceiver: true } },
  ]));
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Open Plain' }));
  await waitFor(() => expect(vault.list).toHaveBeenCalled());
  expect(chip()).toHaveTextContent('REGISTER · desk · off');
  fireEvent.click(screen.getByRole('button', { name: 'Configurations' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Open Secured' }));
  expect(chip()).toHaveTextContent('REGISTER · desk · on');
  fireEvent.click(screen.getByRole('button', { name: 'Start registration' }));

  const { pools } = await confirmRun();
  expect(pools.map((pool) => pool.data.registerAuth)).toEqual([true]);
});

it('opens a reusable test saved with per-group auth flags and applies the one desk setting to its roles', async () => {
  const source = { id: 'blueprint', name: 'Sales', flow: createPoolStarter('uas', undefined, [], 'en') };
  const { registerAuth: _single, ...stored } = packFlow('Agents', [{
    id: 'agents', scenarioId: source.id, rootId: source.flow.nodes[0].id, label: 'Agents', profileId: 'lab',
    group: { startDn: '5000', endDn: '5009' }, target: '', registerCps: '5', startPaused: false, load: {},
  }], [source], false);
  book.entries = decodeBook(JSON.stringify([
    { ...stored, groups: stored.groups.map((group) => ({ ...group, requireAuth: true })) },
  ]));
  renderDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Open Agents' }));
  expect(await screen.findByRole('region', { name: 'Agents' })).toHaveTextContent('5000–5009');
  expect(chip()).toHaveTextContent('REGISTER · desk · on');
  fireEvent.click(screen.getByRole('button', { name: 'REGISTER · desk · on' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review run' }));

  const { pools, preflight } = await confirmRun();
  expect(preflight).not.toMatch(/REGISTER profile/);
  expect(pools.map((pool) => [pool.data.startDn, pool.data.endDn, pool.data.registerAuth])).toEqual([['5000', '5009', false]]);
});
