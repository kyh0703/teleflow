import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { useRunLogStore } from '@/features/logs/store/run-log-store';
import * as appSettings from '@/features/settings/store/app-settings-store';
import { useAppSettingsStore } from '@/features/settings/store/app-settings-store';
import { TestDashboard } from './test-dashboard';

vi.hoisted(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  });
});
const api = vi.hoisted(() => ({ dashboard: vi.fn(), history: vi.fn(), scenarios: vi.fn(), checks: vi.fn(), run: vi.fn() }));
vi.mock('../../../bindings/teleflow/apps/desktop/app', () => ({
  GetTestDashboard: api.dashboard, ListRecentTestRuns: api.history, ListBuiltInChecks: api.checks,
}));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({ RunScenarioTestSuite: api.run }));
vi.mock('../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding', () => ({ ListScenarios: api.scenarios }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: 'en', messages: getTranslations('en') }) }));
vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: '/flow/dashboard' }),
  Link: ({ children, to, search, ...rest }: { children: ReactNode; to: string; search?: { testRun?: number } }) => <a {...rest} href={to + (search?.testRun ? `?testRun=${search.testRun}` : '')}>{children}</a>,
}));
const run = { id: 18, scenarioId: 'ring', scenarioName: 'Missed ring', finishedAt: 20000, execution: 'completed', passed: false, asr: 0, p95: 0, mos: null };
const snapshot = {
  from: 0, to: 86400000, passed: 1, failed: 3, stopped: 6, attempted: 5, answered: 3, worstP95: 0, lowestMos: null, sipProblems: 2,
  recent: [run], failures: [run], buckets: [{ start: 0, passed: 1, failed: 3, stopped: 6 }],
};
const empty = {
  from: 0, to: 86400000, passed: 0, failed: 0, stopped: 0, attempted: 0, answered: 0, worstP95: null, lowestMos: null, sipProblems: 0,
  recent: [], failures: [], buckets: [{ start: 0, passed: 0, failed: 0, stopped: 0 }],
};

beforeEach(() => {
  useRunLogStore.setState({ request: null });
  useAppSettingsStore.setState({ pbxCatalog: undefined, pbxInstances: [] });
  api.dashboard.mockReset().mockResolvedValue(snapshot);
  api.history.mockReset().mockResolvedValue([{ ...run, finishedAt: -86400000 }]);
  api.scenarios.mockResolvedValue([]);
  api.checks.mockResolvedValue([]);
  api.run.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAppSettingsStore.setState({ pbxCatalog: undefined, pbxInstances: [] });
});

const officeProfile = { id: 'office', name: 'Office', host: 'pbx.example.com', port: '5060', transport: 'UDP' as const, registerInterval: '300' };
function catalog(phase: 'loading' | 'ready' | 'error', profiles = [] as typeof officeProfile[] extends never[] ? any[] : any[]) {
  useAppSettingsStore.setState({
    pbxInstances: profiles,
    pbxCatalog: { localProfiles: [], phase, reload: () => {}, save: async (_previous, next) => next },
  });
}

it('shows the dashboard header immediately and keeps the layout while tests load', async () => {
  const pending = Promise.withResolvers<typeof snapshot>();
  api.dashboard.mockReturnValueOnce(pending.promise);
  render(<TestDashboard />);
  expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  expect(screen.getByText('Loading test activity…')).toBeVisible();
  pending.resolve(snapshot);
  expect(await screen.findByText('Pass rate')).toBeVisible();
});

it('does not refetch the same dashboard range when PBX profiles finish loading', async () => {
  let profiles: appSettings.PbxInstanceSettings[] = [];
  vi.spyOn(appSettings, 'usePbxInstances').mockImplementation(() => profiles);
  const { rerender } = render(<TestDashboard />);
  expect(await screen.findByText('Pass rate')).toBeVisible();
  expect(api.dashboard).toHaveBeenCalledTimes(1);
  api.dashboard.mockClear();
  profiles = [{ id: 'office', name: 'Office', host: 'pbx.example.com', port: '5060', transport: 'UDP', registerInterval: '300' }];
  rerender(<TestDashboard />);
  expect(await screen.findByText('Office')).toBeVisible();
  expect(api.dashboard).not.toHaveBeenCalled();
});

it('separates test pass rate, call answer rate, measured zero and unavailable media', async () => {
  render(<TestDashboard />);
  const metrics = within(await screen.findByRole('region', { name: 'Saved SIP tests' }));
  expect(metrics.getByText('25%')).toBeVisible();
  expect(metrics.getByText('60%')).toBeVisible();
  expect(metrics.getByText('0 ms')).toBeVisible();
  expect(metrics.getByText('—')).toBeVisible();
  const table = within(screen.getByRole('table', { name: 'Recent tests' }));
  expect(table.getByRole('link', { name: /Missed ring/ })).toHaveAttribute('href', '/flow/$id?testRun=18');
  fireEvent.click(table.getByRole('button', { name: 'Open logs for test #18' }));
  expect(useRunLogStore.getState().request).toEqual({ testRunId: 18 });
});

it('does not render a notices or release notes section', async () => {
  const { container } = render(<TestDashboard />);
  expect(await screen.findByRole('region', { name: 'Saved SIP tests' })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Notices' })).not.toBeInTheDocument();
  expect(container.querySelector('#dashboard-notices')).toBeNull();
});

it('opens the failed run log even when the latest rerun of the same scenario passed', async () => {
  api.dashboard.mockResolvedValueOnce({ ...snapshot, recent: [{ ...run, id: 19, passed: true }] });
  render(<TestDashboard />);
  const failures = within(await screen.findByRole('region', { name: 'Latest failures' }));
  fireEvent.click(failures.getByRole('button', { name: 'Open logs for test #18' }));
  expect(useRunLogStore.getState().request).toEqual({ testRunId: 18 });
});

it('offers PBX setup and keeps the local guide result open when the first run refreshes the dashboard', async () => {
  const starter = { id: 'builtin-check-call-audio', name: 'Local SIP call', project_id: 'default', created_at: '', updated_at: '' };
  api.dashboard.mockResolvedValueOnce(empty);
  api.history.mockResolvedValueOnce([]);
  api.scenarios.mockResolvedValue([starter]);
  api.checks.mockResolvedValueOnce([{ scenarioId: starter.id, expectations: ['CALL TX INVITE -> RX INVITE=200 -> TX ACK', 'LINK caller -> receiver BY TOKEN TO 200 AUDIO'] }]);
  api.run.mockResolvedValueOnce({
    stopped: false, results: [{ state: 'failed', outcome: { testRunId: 18, result: { execution: 'completed', passed: false } } }],
  });
  render(<TestDashboard />);
  expect(await screen.findByRole('link', { name: /Set up PBX/ })).toHaveAttribute('href', '/settings/sip');
  expect(screen.queryByText('No tests in this period')).toBeNull();
  expect(screen.getByRole('link', { name: /Local SIP call/ })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Saved SIP tests' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'First call guide' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(/Alice 100/)).toBeVisible();
  expect(dialog.getByText(/Bob 200/)).toBeVisible();
  expect(api.run).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Run local test' }));
  expect(await screen.findByText('Recent tests')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'View result #18' })).toHaveAttribute('href', '/flow/$id?testRun=18');
});

it('does not restart onboarding when the selected range excludes older results', async () => {
  api.dashboard.mockResolvedValueOnce(empty);
  render(<TestDashboard />);
  expect(await screen.findByText('No tests in this period')).toBeVisible();
  expect(screen.queryByRole('link', { name: /Set up PBX/ })).toBeNull();
  expect(screen.queryByLabelText(/Alice.*100.*Bob.*200/)).toBeNull();
});

it('waits for PBX profiles to settle before showing onboarding with an empty history', async () => {
  api.dashboard.mockResolvedValue(empty);
  api.history.mockResolvedValue([]);
  catalog('loading');
  render(<TestDashboard />);
  await waitFor(() => expect(api.dashboard).toHaveBeenCalledTimes(1));
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('Loading test activity…')).toBeVisible();
  expect(screen.queryByRole('link', { name: /Set up PBX/ })).not.toBeInTheDocument();
  expect(screen.queryByText('No tests in this period')).not.toBeInTheDocument();
  expect(api.history).not.toHaveBeenCalled();
  act(() => catalog('ready', [officeProfile]));
  expect(await screen.findByText('No tests in this period')).toBeVisible();
  expect(screen.queryByRole('link', { name: /Set up PBX/ })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Create a registered call/ })).toBeVisible();
});

it('shows onboarding after a settled empty catalog with no recent runs', async () => {
  api.dashboard.mockResolvedValue(empty);
  api.history.mockResolvedValue([]);
  catalog('ready', []);
  render(<TestDashboard />);
  expect(await screen.findByRole('link', { name: /Set up PBX/ })).toBeVisible();
  expect(screen.getByRole('link', { name: /Set up PBX/ })).toHaveAttribute('href', '/settings/sip');
});

it('shows onboarding after the last PBX is removed instead of keeping a cached skip', async () => {
  api.dashboard.mockResolvedValue(empty);
  api.history.mockResolvedValue([]);
  catalog('ready', [officeProfile]);
  render(<TestDashboard />);
  expect(await screen.findByText('No tests in this period')).toBeVisible();
  expect(screen.queryByRole('link', { name: /Set up PBX/ })).not.toBeInTheDocument();
  act(() => catalog('ready', []));
  expect(await screen.findByRole('link', { name: /Set up PBX/ })).toBeVisible();
  expect(screen.queryByText('No tests in this period')).not.toBeInTheDocument();
});

it('offers a registered call from saved PBX settings even with no test history', async () => {
  vi.spyOn(appSettings, 'usePbxInstances').mockReturnValue([
    { id: 'office', name: 'Office', host: 'pbx.example.com', port: '5060', transport: 'UDP', registerInterval: '300' },
  ]);
  api.dashboard.mockResolvedValueOnce(empty);
  api.history.mockResolvedValueOnce([]);
  render(<TestDashboard />);
  expect(await screen.findByText('No tests in this period')).toBeVisible();
  expect(screen.getByRole('link', { name: /Create a registered call/ })).toHaveAttribute('href', '/settings/sip');
  expect(screen.getByText('Office')).toBeVisible();
  expect(screen.queryByLabelText(/Alice.*100.*Bob.*200/)).toBeNull();
});

it('lists each PBX endpoint once without presenting legacy pairing as a call route', async () => {
  vi.spyOn(appSettings, 'usePbxInstances').mockReturnValue([
    { id: 'office', name: 'Office', host: 'pbx.example.com', port: '5060', transport: 'UDP', registerInterval: '300', registrationPolicy: 'dual', secondaryId: 'edge' },
    { id: 'edge', name: 'Edge', host: 'edge.example.com', port: '5070', transport: 'UDP', registerInterval: '300' },
  ]);
  render(<TestDashboard />);
  const profiles = within(await screen.findByRole('region', { name: 'PBX profiles' }));
  expect(profiles.getByText('pbx.example.com:5060')).toBeVisible();
  expect(profiles.getByText(/edge\.example\.com:5070/)).toBeVisible();
  expect(profiles.queryByText(/dual registration/i)).toBeNull();
  expect(profiles.getByRole('link', { name: 'Manage endpoints' })).toHaveAttribute('href', '/settings/sip');
});

it('loops the example silently without playback controls and falls back to its poster on error', async () => {
  api.dashboard.mockResolvedValueOnce(empty);
  api.history.mockResolvedValueOnce([]);
  render(<TestDashboard />);
  const label = /Alice.*100.*Bob.*200/;
  const clip = await screen.findByLabelText<HTMLVideoElement>(label);
  expect(clip).toMatchObject({ autoplay: true, loop: true, muted: true, playsInline: true, controls: false });
  fireEvent.play(clip);
  expect(screen.queryByRole('button', { name: /animation/ })).toBeNull();
  fireEvent.error(clip);
  expect(screen.getByRole('img', { name: label })).toHaveAttribute('src', clip.getAttribute('poster'));
});

it('uses the still example until reduced motion is turned off and restores it if re-enabled', async () => {
  const preference = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal('matchMedia', () => preference);
  api.dashboard.mockResolvedValueOnce(empty);
  api.history.mockResolvedValueOnce([]);
  render(<TestDashboard />);
  const label = /Alice.*100.*Bob.*200/;
  expect(await screen.findByRole('img', { name: label })).toBeVisible();
  act(() => {
    preference.matches = false;
    preference.dispatchEvent(new Event('change'));
  });
  expect(screen.getByLabelText(label)).toHaveProperty('autoplay', true);
  act(() => {
    preference.matches = true;
    preference.dispatchEvent(new Event('change'));
  });
  expect(screen.getByRole('img', { name: label })).toBeVisible();
});

it('keeps stopped runs inspectable by keyboard without presenting a pass rate', async () => {
  api.dashboard.mockResolvedValueOnce({
    ...empty, stopped: 1, recent: [{ ...run, execution: 'stopped', asr: null, p95: null }],
    buckets: [{ start: 0, passed: 0, failed: 0, stopped: 1 }],
  });
  render(<TestDashboard />);
  const bucket = await screen.findByRole('img', { name: /0 passed, 0 failed, 1 stopped/ });
  expect(bucket.tabIndex).toBe(0);
  fireEvent.focus(bucket);
  expect(screen.getByText(/0 passed, 0 failed, 1 stopped/)).toBeVisible();
  fireEvent.blur(bucket);
  expect(screen.queryByText(/0 passed, 0 failed, 1 stopped/)).toBeNull();
  expect(screen.getByRole('table', { name: 'Recent tests' })).toBeVisible();
  expect(screen.queryByText('Pass rate')).toBeNull();
});

it('distinguishes a pending scenario retry from a failed or empty list', async () => {
  const retry = Promise.withResolvers<[]>();
  api.scenarios.mockRejectedValueOnce(new Error('unavailable')).mockReturnValueOnce(retry.promise);
  render(<TestDashboard />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load scenarios');
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('table', { name: 'Recent tests' })).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('status')).toBeVisible();
  expect(screen.queryByText('No scenarios yet')).toBeNull();
  retry.resolve([]);
  expect(await screen.findByText('No scenarios yet')).toBeVisible();
});

it('does not replace a newly chosen period with the response for the previous one', async () => {
  const old = Promise.withResolvers<typeof snapshot>();
  api.dashboard.mockReturnValueOnce(old.promise).mockResolvedValueOnce(empty);
  render(<TestDashboard />);
  fireEvent.click(screen.getByRole('button', { name: '30 days' }));
  expect(await screen.findByText('No tests in this period')).toBeVisible();
  old.resolve(snapshot);
  await old.promise;
  expect(screen.queryByText('Missed ring')).toBeNull();
  expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
});

it('lets the operator retry a failed query instead of presenting an empty history', async () => {
  api.dashboard.mockRejectedValueOnce(new Error('db unavailable'));
  render(<TestDashboard />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the test dashboard.');
  expect(screen.queryByText('No tests in this period')).toBeNull();
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('table', { name: 'Recent tests' })).toBeVisible();
});
