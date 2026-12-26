import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as WailsRuntime from '@wailsio/runtime';
import { getTranslations } from '@/lib/i18n/messages';
import { I18nProvider } from '@/lib/i18n/provider';
import { chooseOption } from '@/test/choose-option';
import { useRunLogStore } from '@/features/logs/store/run-log-store';
import type { RegisterProfile } from '@/features/register-profiles/types';
import { useSuiteRunStore } from '../store/suite-run-store';
import { Summary } from '../../../../bindings/teleflow/internal/app/execution/testsuite/models';
import { ScenarioTestSuiteDialog } from './scenario-test-suite-dialog';

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  stop: vi.fn(),
  exportCI: vi.fn(),
  persist: vi.fn(),
  verify: vi.fn(),
  listRegisterProfiles: vi.fn(),
  registerSelection: vi.fn(),
  listener: undefined as undefined | ((event: { data: unknown }) => void),
}));
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({ RunScenarioTestSuite: mocks.run, StopScenarioTestSuite: mocks.stop }));
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding', () => ({ SaveScenarioCISuite: mocks.exportCI }));
vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  GetWorkspaces: async () => ({ activeId: 'default', workspaces: [{ id: 'default', name: 'Default', production: false }] }),
  ListRegisterProfiles: mocks.listRegisterProfiles,
  GetRegisterSelection: mocks.registerSelection,
}));
vi.mock('@wailsio/runtime', async (original) => ({
  ...await original<typeof WailsRuntime>(),
  Events: { On: (_name: string, listener: typeof mocks.listener) => {
    mocks.listener = listener;
    return () => { mocks.listener = undefined; };
  } },
}));

beforeEach(() => {
  useRunLogStore.setState({ request: null, revision: 0 });
  useSuiteRunStore.setState({ run: null, error: '' });
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
  mocks.run.mockReset();
  mocks.stop.mockReset().mockResolvedValue(undefined);
  mocks.exportCI.mockReset();
  mocks.persist.mockReset().mockResolvedValue(true);
  mocks.verify.mockReset().mockResolvedValue(new Map());
  mocks.listRegisterProfiles.mockReset().mockResolvedValue([]);
  mocks.registerSelection.mockReset().mockResolvedValue({ defaultProfileId: '', pins: {} });
});

afterEach(() => vi.unstubAllGlobals());

const alpha = { id: 'alpha', name: 'Alpha', expectations: 'INVITE=200', gate: '' };
const beta = { id: 'beta', name: 'Beta', expectations: 'REGISTER=200\nOPTIONS=200', gate: 'p95<=350', localOnly: true };
const lab = { id: 'lab', name: 'Lab', expectations: 'BYE=200', gate: '' };
const missing = { id: 'gone', name: 'Retired', expectations: '', gate: '' };
const storedFlows = new Map([
  ['alpha', { expectations: 'INVITE=200', flowSha256: 'a'.repeat(64) }],
  ['beta', { expectations: 'REGISTER=200', flowSha256: 'b'.repeat(64) }],
  ['lab', { expectations: 'BYE=200', flowSha256: 'c'.repeat(64) }],
]);

function registerProfile(id: string, revision: string): RegisterProfile {
  return { id, revision, name: id, hasDefault: true, defaultAuthId: '', dnCount: 0 };
}

function openSavedSuite() {
  fireEvent.click(screen.getByRole('button', { name: 'Test suite' }));
  return chooseOption(screen.getByRole('combobox', { name: 'Saved suites' }), 'Nightly');
}

function renderSavedSuite(selection: readonly unknown[]) {
  localStorage.setItem('teleflow-test-suites', JSON.stringify([{ id: 'nightly', name: 'Nightly', selection }]));
  render(<I18nProvider>
    <ScenarioTestSuiteDialog builtInChecks={new Map()} scenarios={[alpha, beta, { id: 'lab', name: 'Lab' }]}
      loading={false} engineRunning={false} persistFlowSession={mocks.persist} verifyStoredEndpoints={mocks.verify} />
  </I18nProvider>);
  return openSavedSuite();
}

it('restores legacy members as enabled and keeps their order and rules across a saved pause', async () => {
  mocks.run
    .mockImplementationOnce(async (suiteId) => ({ suiteId, stopped: false, results: [{ scenarioId: 'alpha', state: 'passed' }] }))
    .mockImplementationOnce(async (suiteId) => ({ suiteId, stopped: false, results: [
      { scenarioId: 'beta', state: 'failed' }, { scenarioId: 'alpha', state: 'passed' },
    ] }));
  await renderSavedSuite([beta, alpha]);
  const toggle = () => screen.getByRole('switch', { name: 'Enable Beta' });
  expect(toggle()).toBeChecked();
  fireEvent.click(toggle());
  fireEvent.click(screen.getByRole('button', { name: 'Update suite' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await openSavedSuite();
  expect(toggle()).not.toBeChecked();
  expect(screen.getByText('1 of 2 enabled')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Run suite' }));
  expect(await screen.findByText('Suite complete')).toBeVisible();
  expect(mocks.verify).toHaveBeenCalledWith([{ id: 'alpha', name: 'Alpha' }]);
  expect(mocks.run).toHaveBeenCalledWith(expect.any(String), [{ scenarioId: 'alpha', expectations: ['INVITE=200'], gate: '' }]);
  expect(screen.getByRole('tab', { name: 'Run log', selected: true })).toBeVisible();
  expect(screen.queryByRole('switch')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  fireEvent.click(toggle());
  expect(screen.getByRole('textbox', { name: 'Expected SIP responses: Beta' })).toHaveValue('REGISTER=200\nOPTIONS=200');
  expect(screen.getByRole('textbox', { name: 'Metric thresholds (optional): Beta' })).toHaveValue('p95<=350');
  fireEvent.click(screen.getByRole('tab', { name: 'Run log' }));
  const previous = within(screen.getByRole('table', { name: 'Suite results' }));
  expect(previous.getByRole('row', { name: /Alpha/ })).toHaveTextContent('PASS');
  expect(previous.queryByRole('row', { name: /Beta/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
  fireEvent.click(screen.getByRole('button', { name: 'Run suite' }));
  expect(await screen.findByText('Suite complete')).toBeVisible();
  expect(mocks.run).toHaveBeenLastCalledWith(expect.any(String), [
    { scenarioId: 'beta', expectations: ['REGISTER=200', 'OPTIONS=200'], gate: 'p95<=350', localOnly: true },
    { scenarioId: 'alpha', expectations: ['INVITE=200'], gate: '' },
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Compare runs' }));
  const comparison = within(screen.getByRole('table', { name: 'Suite comparison' }));
  const [before, after] = within(comparison.getByRole('row', { name: /Beta/ })).getAllByRole('cell');
  expect(within(before).getByLabelText('Not part of this run')).toBeVisible();
  expect(after).toHaveTextContent('#1FAIL');
});

it('allows saving an all-off suite but validates missing scenarios and blank checks as soon as they are enabled', async () => {
  await renderSavedSuite([missing, { ...alpha, expectations: ' ' }, beta]);
  const run = screen.getByRole('button', { name: 'Run suite' });
  const exportCI = screen.getByRole('button', { name: 'Export CI suite' });
  fireEvent.click(screen.getByRole('button', { name: 'Disable all' }));
  expect(run).toBeDisabled();
  expect(exportCI).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Update suite' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await openSavedSuite();
  expect(screen.getAllByRole('switch', { checked: false })).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Enable all' }));
  expect(screen.getAllByRole('switch', { checked: true })).toHaveLength(3);
  expect(screen.getByRole('button', { name: 'Run suite' })).toBeDisabled();
  fireEvent.click(screen.getByRole('switch', { name: 'Enable Retired' }));
  expect(screen.getByRole('button', { name: 'Export CI suite' })).toBeDisabled();
  fireEvent.click(screen.getByRole('switch', { name: 'Enable Alpha' }));
  expect(screen.getByRole('button', { name: 'Run suite' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Export CI suite' })).toBeEnabled();
});

it('tracks the enabled rows during stop and retry even when switching back to settings', async () => {
  const pending = Promise.withResolvers<Summary>();
  mocks.run.mockReturnValueOnce(pending.promise).mockImplementationOnce(async (suiteId) => ({
    suiteId, stopped: false, results: [{ scenarioId: 'beta', state: 'passed' }, { scenarioId: 'alpha', state: 'failed' }],
  }));
  mocks.stop.mockRejectedValueOnce(new Error('Stop unavailable'));
  await renderSavedSuite([{ ...missing, enabled: false }, beta, alpha]);
  fireEvent.click(screen.getByRole('button', { name: 'Run suite' }));
  await screen.findByRole('button', { name: 'Stop suite' });
  const suiteId = mocks.run.mock.calls[0][0];
  act(() => mocks.listener?.({ data: { suiteId, index: 0, step: { scenarioId: 'beta', state: 'running' } } }));
  expect(screen.getByRole('row', { name: /Beta/ })).toHaveTextContent('Running');
  expect(screen.getByRole('row', { name: /Alpha/ })).toHaveTextContent('Queued');
  expect(screen.queryByRole('row', { name: /Retired/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
  expect(screen.getByRole('switch', { name: 'Enable Beta' })).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Stop suite' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Stop unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Stop suite' }));
  expect(mocks.stop).toHaveBeenLastCalledWith(suiteId);
  await act(async () => pending.resolve({ suiteId, stopped: true, results: [
    { scenarioId: 'beta', state: 'stopped' }, { scenarioId: 'alpha', state: 'not-run' },
  ] }));
  fireEvent.click(screen.getByRole('tab', { name: 'Run log' }));
  expect(screen.getByRole('row', { name: /Beta/ })).toHaveTextContent('Stopped');
  expect(screen.getByRole('row', { name: /Alpha/ })).toHaveTextContent('Not run');
  fireEvent.click(screen.getByRole('button', { name: 'Run again' }));
  expect(await screen.findByText('Suite complete')).toBeVisible();
  expect(mocks.run).toHaveBeenLastCalledWith(expect.not.stringMatching(`^${suiteId}$`), [
    { scenarioId: 'beta', expectations: ['REGISTER=200', 'OPTIONS=200'], gate: 'p95<=350', localOnly: true },
    { scenarioId: 'alpha', expectations: ['INVITE=200'], gate: '' },
  ]);
  expect(screen.getByRole('row', { name: /Alpha/ })).toHaveTextContent('FAIL');
});

it('persists before CI export, sends only enabled rules in order and clears the previous path on cancellation', async () => {
  const saving = Promise.withResolvers<boolean>();
  mocks.persist.mockReturnValueOnce(saving.promise);
  mocks.exportCI.mockResolvedValueOnce('/tmp/Team checks').mockResolvedValueOnce('');
  mocks.verify.mockResolvedValue(storedFlows);
  mocks.listRegisterProfiles.mockResolvedValue([registerProfile('office', 'office-r1')]);
  await renderSavedSuite([
    { ...missing, enabled: false }, { ...beta, expectations: ' REGISTER=200 \r\n \r\n OPTIONS=200 ' },
    { id: 'lab', name: 'Lab', enabled: false, expectations: '', gate: '' }, { ...alpha, expectations: '', gate: ' asr>=95 ' },
  ]);
  const exportCI = screen.getByRole('button', { name: 'Export CI suite' });
  fireEvent.click(exportCI);
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(mocks.exportCI).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
  await act(async () => saving.resolve(true));
  expect(mocks.verify).toHaveBeenCalledWith([{ id: 'beta', name: 'Beta' }, { id: 'alpha', name: 'Alpha' }]);
  expect(mocks.exportCI).toHaveBeenCalledExactlyOnceWith([
    { scenarioId: 'beta', expectations: ['REGISTER=200', 'OPTIONS=200'], gate: 'p95<=350', localOnly: true },
    { scenarioId: 'alpha', expectations: [], gate: 'asr>=95' },
  ]);
  for (const item of mocks.exportCI.mock.calls[0][0]) expect(item).not.toHaveProperty('registerApproval');
  expect(mocks.listRegisterProfiles).not.toHaveBeenCalled();
  expect(screen.getByText(/\/tmp\/Team checks/)).toBeVisible();
  expect(screen.getByText('teleflow run --suite suite.json --output-dir results')).toBeVisible();
  expect(screen.getByText(/suite-result\.xml/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Export CI suite' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Export CI suite' })).toBeEnabled());
  expect(screen.queryByText(/\/tmp\/Team checks/)).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(mocks.run).not.toHaveBeenCalled();
});

it('blocks CI export on failed persistence or stale endpoints and reports export failures', async () => {
  mocks.persist.mockResolvedValueOnce(false);
  mocks.verify.mockRejectedValueOnce(new Error('Stale PBX'));
  mocks.exportCI.mockRejectedValueOnce(new Error('Directory already exists'));
  await renderSavedSuite([alpha]);
  const exportSuite = () => fireEvent.click(screen.getByRole('button', { name: 'Export CI suite' }));
  exportSuite();
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not be saved/i);
  expect(mocks.verify).not.toHaveBeenCalled();
  exportSuite();
  expect(await screen.findByRole('alert')).toHaveTextContent('Stale PBX');
  expect(mocks.exportCI).not.toHaveBeenCalled();
  exportSuite();
  expect(await screen.findByRole('alert')).toHaveTextContent('Directory already exists');
  expect(screen.getByRole('button', { name: 'Run suite' })).toBeEnabled();
});

it('runs each remote scenario with the profile applied to it and its stored flow digest, and local-only steps without one', async () => {
  mocks.run.mockImplementationOnce(async (suiteId) => ({ suiteId, stopped: false, results: [] }));
  mocks.verify.mockResolvedValue(storedFlows);
  mocks.listRegisterProfiles.mockResolvedValue([registerProfile('office', 'office-r1'), registerProfile('uat', 'uat-r4')]);
  mocks.registerSelection.mockResolvedValue({ defaultProfileId: 'office', pins: { lab: 'uat', beta: 'uat' } });
  await renderSavedSuite([alpha, beta, lab]);

  fireEvent.click(screen.getByRole('button', { name: 'Run suite' }));

  await waitFor(() => expect(mocks.run).toHaveBeenCalledExactlyOnceWith(expect.any(String), [
    {
      scenarioId: 'alpha', expectations: ['INVITE=200'], gate: '',
      registerApproval: { workspaceId: 'default', flowSha256: 'a'.repeat(64), profileId: 'office', revision: 'office-r1' },
    },
    { scenarioId: 'beta', expectations: ['REGISTER=200', 'OPTIONS=200'], gate: 'p95<=350', localOnly: true },
    {
      scenarioId: 'lab', expectations: ['BYE=200'], gate: '',
      registerApproval: { workspaceId: 'default', flowSha256: 'c'.repeat(64), profileId: 'uat', revision: 'uat-r4' },
    },
  ]));
  expect(mocks.run.mock.calls[0][1][1]).not.toHaveProperty('registerApproval');
});

it('runs a remote scenario without an approval when no profile applies to it', async () => {
  mocks.run.mockImplementationOnce(async (suiteId) => ({ suiteId, stopped: false, results: [] }));
  mocks.verify.mockResolvedValue(storedFlows);
  mocks.listRegisterProfiles.mockResolvedValue([registerProfile('office', 'office-r1'), registerProfile('uat', 'uat-r4')]);
  mocks.registerSelection.mockResolvedValue({ defaultProfileId: '', pins: { lab: 'uat' } });
  await renderSavedSuite([alpha, lab]);

  fireEvent.click(screen.getByRole('button', { name: 'Run suite' }));

  await waitFor(() => expect(mocks.run).toHaveBeenCalledExactlyOnceWith(expect.any(String), [
    { scenarioId: 'alpha', expectations: ['INVITE=200'], gate: '' },
    {
      scenarioId: 'lab', expectations: ['BYE=200'], gate: '',
      registerApproval: { workspaceId: 'default', flowSha256: 'c'.repeat(64), profileId: 'uat', revision: 'uat-r4' },
    },
  ]));
  expect(mocks.run.mock.calls[0][1][0]).not.toHaveProperty('registerApproval');
});

it.each(['Run suite', 'Export CI suite'])('explains in the user language why %s stops on a stored scenario with old credentials', async (action) => {
  mocks.verify.mockRejectedValue(new Error('load scenario: register_profile_migration_required'));
  await renderSavedSuite([alpha]);

  fireEvent.click(screen.getByRole('button', { name: action }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(getTranslations('en').registerProfiles.errors.migrationRequired);
  expect(alert).not.toHaveTextContent('register_profile_');
  expect(mocks.run).not.toHaveBeenCalled();
  expect(mocks.exportCI).not.toHaveBeenCalled();
});

it('closes the completed suite dialog before opening a step run log', async () => {
  const summary = Summary.createFrom({ suiteId: 'suite', stopped: false, results: [{ scenarioId: 'lab', state: 'failed', outcome: { logRunId: 'step-log', historyError: '', result: { execution: 'completed', passed: false } } }] });
  const { promise, resolve: finish } = Promise.withResolvers<Summary>();
  mocks.run.mockReturnValue(promise);
  render(<I18nProvider><ScenarioTestSuiteDialog builtInChecks={new Map([['lab', 'INVITE=200']])} scenarios={[{ id: 'lab', name: 'Lab' }]} loading={false} engineRunning={false} persistFlowSession={async () => true} verifyStoredEndpoints={async () => new Map()} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Starter checks' }));
  fireEvent.click(screen.getByRole('button', { name: 'Run suite' }));
  await vi.waitFor(() => expect(mocks.run).toHaveBeenCalled());
  const suiteId = mocks.run.mock.calls[0][0];
  act(() => mocks.listener?.({ data: { suiteId, index: 0, step: summary.results[0] } }));
  expect(screen.queryByRole('button', { name: 'Open run logs' })).not.toBeInTheDocument();
  await act(async () => finish(summary));
  fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Run log' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Open run logs' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(useRunLogStore.getState().request).toEqual({ runId: 'step-log' });
});
