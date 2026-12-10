import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type * as WailsRuntime from '@wailsio/runtime';
import { I18nProvider } from '@/lib/i18n/provider';
import { useRunLogStore } from '@/features/logs/store/run-log-store';
import { Summary } from '../../../../bindings/teleflow/internal/app/execution/testsuite/models';
import { ScenarioTestSuiteDialog } from './scenario-test-suite-dialog';

const mocks = vi.hoisted(() => ({ run: vi.fn(), listener: undefined as undefined | ((event: { data: unknown }) => void) }));
vi.mock('@/features/execution/hooks/use-built-in-checks', () => ({ useBuiltInChecks: () => new Map([['lab', 'INVITE=200']]) }));
vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({ RunScenarioTestSuite: mocks.run, StopScenarioTestSuite: vi.fn() }));
vi.mock('@wailsio/runtime', async (original) => ({ ...await original<typeof WailsRuntime>(), Events: { On: (_name: string, listener: typeof mocks.listener) => { mocks.listener = listener; return () => {}; } } }));

beforeEach(() => {
  useRunLogStore.setState({ request: null, revision: 0 });
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
  mocks.run.mockReset();
});

it('closes the completed suite dialog before opening a step run log', async () => {
  const summary = Summary.createFrom({ suiteId: 'suite', stopped: false, results: [{ scenarioId: 'lab', state: 'failed', outcome: { logRunId: 'step-log', historyError: '', result: { execution: 'completed', passed: false } } }] });
  const { promise, resolve: finish } = Promise.withResolvers<Summary>();
  mocks.run.mockReturnValue(promise);
  render(<I18nProvider><ScenarioTestSuiteDialog scenarios={[{ id: 'lab', name: 'Lab' }]} loading={false} engineRunning={false} persistFlowSession={async () => true} verifyStoredEndpoints={async () => {}} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Starter checks' }));
  fireEvent.click(screen.getByRole('button', { name: 'Run suite' }));
  await vi.waitFor(() => expect(mocks.run).toHaveBeenCalled());
  const suiteId = mocks.run.mock.calls[0][0];
  act(() => mocks.listener?.({ data: { suiteId, index: 0, step: summary.results[0] } }));
  expect(screen.queryByRole('button', { name: 'Open run logs' })).not.toBeInTheDocument();
  await act(async () => finish(summary));
  fireEvent.click(await screen.findByRole('button', { name: 'Open run logs' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(useRunLogStore.getState().request).toEqual({ runId: 'step-log' });
});
