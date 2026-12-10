import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { OverlayProvider } from 'overlay-kit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as WailsRuntime from '@wailsio/runtime'
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store'

import { ScenarioTree } from './scenario-tree'
import { showCreateScenarioModal } from './create-scenario-modal'
import { FlowEmptyShell } from '@/routes/flow.index'
import { Check, GateCheck, Metrics, Result } from '../../../../bindings/teleflow/internal/app/execution/sipcheck/models'
import type { Item, Step, Summary } from '../../../../bindings/teleflow/internal/app/execution/testsuite/models'

const suiteListeners = vi.hoisted(() => new Map<string, (event: { data: unknown }) => void>())

const mocks = vi.hoisted(() => ({
  isDirty: false,
  saveNow: vi.fn<(...args: any[]) => Promise<void>>(),
  saveStatusByScenarioId: {} as Record<string, 'saved' | 'modified' | 'saving'>,
  currentScenarioId: 'scenario-1',
  lastOpenedScenarioId: null as string | null,
  executionStatus: 'idle',
  activeExecutionScenarioId: null as string | null,
  clearScenarioSession: vi.fn(),
  resetExecution: vi.fn(),
  syncEngineRunningState: vi.fn(),
  showExecutionTimeline: vi.fn(),
  setLastOpenedScenario: vi.fn(),
  setLeftPanel: vi.fn(),
  resetForFlowRoot: vi.fn(),
  listRecentTestRuns: vi.fn(),
  listBuiltInChecks: vi.fn(),
  navigate: vi.fn(),
  showConfirmModal: vi.fn<(...args: any[]) => Promise<boolean>>(),
  toastError: vi.fn(),
  pbxInstances: [] as PbxInstanceSettings[],
  listScenarios: vi.fn<(...args: any[]) => Promise<any[]>>(),
  createScenario: vi.fn(),
  createScenarioFromTemplate: vi.fn(),
  loadScenario: vi.fn(),
  saveScenario: vi.fn(),
  renameScenario: vi.fn(),
  deleteScenario: vi.fn(),
  startScenario: vi.fn(),
  stopScenario: vi.fn(),
  runScenarioTestSuite: vi.fn<(suiteId: string, items: Item[]) => Promise<Summary>>(),
  stopScenarioTestSuite: vi.fn<(suiteId: string) => Promise<void>>(),
  saveSuiteComparisonReport: vi.fn<(html: string) => Promise<string>>(),
  showTextInputModal: vi.fn<(...args: any[]) => Promise<string | null>>(),
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (config: unknown) => config,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => mocks.navigate,
}))

vi.mock('../../../../bindings/teleflow/apps/desktop/app', () => ({
  ListRecentTestRuns: mocks.listRecentTestRuns,
  ListBuiltInChecks: mocks.listBuiltInChecks,
  CreateScenarioFromTemplate: mocks.createScenarioFromTemplate,
}))

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  RunScenarioTestSuite: mocks.runScenarioTestSuite,
  StopScenarioTestSuite: mocks.stopScenarioTestSuite,
  SaveSuiteComparisonReport: mocks.saveSuiteComparisonReport,
}))

vi.mock('@wailsio/runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof WailsRuntime>()
  return {
    ...runtime,
    System: { ...runtime.System, Environment: async () => ({ PlatformInfo: {} }) },
    Events: {
      ...runtime.Events,
      On: (name: string, listener: (event: { data: unknown }) => void) => {
        suiteListeners.set(name, listener)
        return () => { suiteListeners.delete(name) }
      },
    },
  }
})

vi.mock('../hooks/use-scenario-api', () => ({
  useScenarioApi: () => ({
    listScenarios: mocks.listScenarios,
    createScenario: mocks.createScenario,
    loadScenario: mocks.loadScenario,
    saveScenario: mocks.saveScenario,
    renameScenario: mocks.renameScenario,
    deleteScenario: mocks.deleteScenario,
  }),
}))

vi.mock('../store/scenario-store', () => ({
  useScenarioIsDirty: () => mocks.isDirty,
  useScenarioSaveStatusMap: () => mocks.saveStatusByScenarioId,
  useScenarioActions: () => ({
    clearScenarioSession: mocks.clearScenarioSession,
  }),
}))

vi.mock('../builder/store/flow-editor-context', () => ({
  useOptionalFlowEditorContext: () => ({
    nodes: [],
    edges: [],
    actions: {
      saveNow: mocks.saveNow,
      setValidationErrors: vi.fn(),
    },
  }),
}))

vi.mock('@/features/settings/store/app-settings-store', () => ({
  usePbxInstances: () => mocks.pbxInstances,
}))

vi.mock('sonner', () => ({
  toast: {
    error: mocks.toastError,
  },
}))

vi.mock('../hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({
    scenarioId: mocks.currentScenarioId,
    scenarioName: 'Scenario 1',
    isFlowRoot: false,
    isFlowScenarioRoute: true,
  }),
}))

vi.mock('@/layouts/store/workspace-panel-store', () => ({
  useWorkspacePanelActions: () => ({
    showExecutionTimeline: mocks.showExecutionTimeline,
    setLastOpenedScenario: mocks.setLastOpenedScenario,
    setLeftPanel: mocks.setLeftPanel,
    resetForFlowRoot: mocks.resetForFlowRoot,
  }),
  useWorkspaceLastOpenedScenarioId: () => mocks.lastOpenedScenarioId,
}))

vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionStatus: () => mocks.executionStatus,
  useExecutionActiveScenarioId: () => mocks.activeExecutionScenarioId,
  useExecutionActions: () => ({
    reset: mocks.resetExecution,
    syncEngineRunningState: mocks.syncEngineRunningState,
  }),
}))

vi.mock('@/features/execution/hooks/use-engine-api', () => ({
  useEngineApi: () => ({
    startScenario: mocks.startScenario,
    stopScenario: mocks.stopScenario,
  }),
}))

vi.mock('@/features/execution/hooks/use-engine-running-sync', () => ({
  useEngineRunningSync: () => undefined,
}))

vi.mock('@/components/modal/confirm-modal', () => ({
  showConfirmModal: mocks.showConfirmModal,
}))

vi.mock('@/components/modal/text-input-modal', () => ({
  showTextInputModal: mocks.showTextInputModal,
}))

vi.mock('./create-scenario-modal', { spy: true })

vi.mock('@/lib/i18n/provider', async () => {
  const actual = await vi.importActual<typeof import('@/lib/i18n/messages')>('@/lib/i18n/messages')

  return {
    useI18n: () => ({
      locale: mocks.locale,
      setLocale: vi.fn(),
      messages: actual.getTranslations(mocks.locale),
    }),
  }
})

const starterCatalog = [
  { scenarioId: 'builtin-check-call-audio', expectations: ['INVITE=200', 'LINK caller -> receiver BY TOKEN TO 200 AUDIO'] },
  { scenarioId: 'builtin-check-prack', expectations: ['PRACK RX INVITE=180 ON caller', 'PRACK TX INVITE=180 ON receiver'] },
]
const starterAudio = { id: 'builtin-check-call-audio', name: 'Starter Call Audio' }
const starterPrack = { id: 'builtin-check-prack', name: 'Starter PRACK' }

async function openTestSuite(scenario = 'Scenario 2') {
  await screen.findByText(scenario)
  fireEvent.click(screen.getByRole('button', { name: 'Test suite' }))
  return within(await screen.findByRole('dialog', { name: 'Test suite' }))
}

function emitSuiteStep(suiteId: string, index: number, step: Step) {
  act(() => suiteListeners.get('scenario:suite-step')?.({ data: { suiteId, index, step } }))
}

function suiteResultRows() {
  return Array.from(screen.getByRole('list', { name: 'Suite results' }).children, (row) => within(row as HTMLElement))
}

describe('ScenarioTree flow persistence', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
    })
    mocks.isDirty = false
    mocks.saveNow.mockReset()
    mocks.saveNow.mockResolvedValue(undefined)
    mocks.saveStatusByScenarioId = {}
    mocks.currentScenarioId = 'scenario-1'
    mocks.lastOpenedScenarioId = null
    mocks.executionStatus = 'idle'
    mocks.activeExecutionScenarioId = null
    mocks.clearScenarioSession.mockReset()
    mocks.resetExecution.mockReset()
    mocks.syncEngineRunningState.mockReset()
    mocks.showExecutionTimeline.mockReset()
    mocks.setLastOpenedScenario.mockReset()
    mocks.setLeftPanel.mockReset()
    mocks.navigate.mockReset()
    mocks.showConfirmModal.mockReset()
    mocks.toastError.mockReset()
    mocks.pbxInstances = [
      {
        id: 'pbx-1',
        name: 'Local PBX',
        host: '127.0.0.1',
        port: '5060',
        transport: 'UDP',
        registerInterval: '300',
      },
    ]
    mocks.listScenarios.mockReset()
    mocks.listBuiltInChecks.mockReset().mockResolvedValue([])
    mocks.createScenario.mockReset()
    mocks.createScenarioFromTemplate.mockReset()
    mocks.loadScenario.mockReset()
    mocks.loadScenario.mockResolvedValue({
      id: 'scenario-2',
      name: 'Scenario 2',
      flow_data: JSON.stringify({ nodes: [], edges: [] }),
    })
    mocks.saveScenario.mockReset()
    mocks.saveScenario.mockResolvedValue(undefined)
    mocks.renameScenario.mockReset()
    mocks.deleteScenario.mockReset()
    mocks.startScenario.mockReset()
    mocks.stopScenario.mockReset()
    mocks.runScenarioTestSuite.mockReset()
    mocks.stopScenarioTestSuite.mockReset()
    mocks.saveSuiteComparisonReport.mockReset()
    mocks.saveSuiteComparisonReport.mockResolvedValue('/reports/suite-comparison.html')
    suiteListeners.clear()
    mocks.showTextInputModal.mockReset()
    vi.mocked(showCreateScenarioModal).mockReset()
    mocks.locale = 'en'

    mocks.listScenarios.mockResolvedValue([
      {
        id: 'scenario-1',
        name: 'Scenario 1',
        created_at: '2026-04-09T09:00:00Z',
        updated_at: '2026-04-09T11:00:00Z',
      },
      {
        id: 'scenario-2',
        name: 'Scenario 2',
        created_at: '2026-04-09T09:30:00Z',
        updated_at: '2026-04-09T10:00:00Z',
      },
    ])
  })

  it('opens starter checks in catalog order with runnable rules but waits for Run suite', async () => {
    mocks.listBuiltInChecks.mockResolvedValue(starterCatalog)
    mocks.listScenarios.mockResolvedValue([starterPrack, starterAudio])
    mocks.runScenarioTestSuite.mockImplementation(async (suiteId) => ({ suiteId, stopped: false, results: [] }))
    render(<ScenarioTree />)

    fireEvent.click(await screen.findByRole('button', { name: 'Starter checks' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Test suite' }))
    const run = dialog.getByRole('button', { name: 'Run suite' })
    expect(run).toBeEnabled()
    expect(mocks.runScenarioTestSuite).not.toHaveBeenCalled()

    fireEvent.click(run)
    await waitFor(() => expect(mocks.runScenarioTestSuite).toHaveBeenCalledWith(expect.any(String), [
      { scenarioId: 'builtin-check-call-audio', expectations: ['INVITE=200', 'LINK caller -> receiver BY TOKEN TO 200 AUDIO'], gate: '', localOnly: true },
      { scenarioId: 'builtin-check-prack', expectations: ['PRACK RX INVITE=180 ON caller', 'PRACK TX INVITE=180 ON receiver'], gate: '', localOnly: true },
    ]))
  })

  it('selects only installed catalog scenarios when another starter scenario has been deleted', async () => {
    mocks.listBuiltInChecks.mockResolvedValue(starterCatalog)
    mocks.listScenarios.mockResolvedValue([starterPrack, { id: 'builtin-check-copied', name: 'Copied starter check' }])
    render(<ScenarioTree />)

    fireEvent.click(await screen.findByRole('button', { name: 'Starter checks' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Test suite' }))
    expect(dialog.getByRole('checkbox', { name: 'Starter PRACK' })).toBeChecked()
    expect(dialog.getByRole('checkbox', { name: 'Copied starter check' })).not.toBeChecked()
    expect(dialog.queryByRole('textbox', { name: 'Expected SIP responses: Starter Call Audio' })).not.toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Run suite' })).toBeEnabled()
  })

  it('prefills catalog rules when a starter scenario is selected individually in a suite', async () => {
    mocks.listBuiltInChecks.mockResolvedValue(starterCatalog)
    mocks.listScenarios.mockResolvedValue([starterPrack])
    render(<ScenarioTree />)
    const dialog = await openTestSuite(starterPrack.name)

    fireEvent.click(await dialog.findByRole('checkbox', { name: 'Starter PRACK' }))

    expect(dialog.getByRole('textbox', { name: 'Expected SIP responses: Starter PRACK' }))
      .toHaveValue('PRACK RX INVITE=180 ON caller\nPRACK TX INVITE=180 ON receiver')
  })

  it('saves a starter-based suite separately without changing a previously saved suite', async () => {
    mocks.listBuiltInChecks.mockResolvedValue(starterCatalog)
    mocks.listScenarios.mockResolvedValue([starterPrack])
    mocks.runScenarioTestSuite.mockImplementation(async (suiteId) => ({ suiteId, stopped: false, results: [] }))
    const app = render(<ScenarioTree />)
    let dialog = await openTestSuite(starterPrack.name)
    fireEvent.click(await dialog.findByRole('checkbox', { name: 'Starter PRACK' }))
    fireEvent.change(dialog.getByRole('textbox', { name: 'Expected SIP responses: Starter PRACK' }), { target: { value: 'INVITE=486' } })
    fireEvent.change(dialog.getByRole('textbox', { name: 'Suite name' }), { target: { value: 'My SIP checks' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save suite' }))

    fireEvent.click(await dialog.findByRole('button', { name: 'Use starter checks' }))
    fireEvent.change(dialog.getByRole('textbox', { name: 'Suite name' }), { target: { value: 'Local SIP checks' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save suite' }))
    app.unmount()

    render(<ScenarioTree />)
    dialog = await openTestSuite(starterPrack.name)
    const suite = (dialog.getByRole('option', { name: 'My SIP checks' }) as HTMLOptionElement).value
    fireEvent.change(dialog.getByRole('combobox', { name: 'Saved suites' }), { target: { value: suite } })
    expect(dialog.getByRole('textbox', { name: 'Expected SIP responses: Starter PRACK' })).toHaveValue('INVITE=486')
    const localSuite = (dialog.getByRole('option', { name: 'Local SIP checks' }) as HTMLOptionElement).value
    expect(mocks.runScenarioTestSuite).not.toHaveBeenCalled()
    fireEvent.change(dialog.getByRole('combobox', { name: 'Saved suites' }), { target: { value: localSuite } })
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))
    await waitFor(() => expect(mocks.runScenarioTestSuite).toHaveBeenCalledWith(expect.any(String), [
      { scenarioId: 'builtin-check-prack', expectations: ['PRACK RX INVITE=180 ON caller', 'PRACK TX INVITE=180 ON receiver'], gate: '', localOnly: true },
    ]))
  })

  it('replays the saved order and checks after reopening the app without starting on load', async () => {
    mocks.runScenarioTestSuite.mockImplementation(async (suiteId) => ({ suiteId, stopped: false, results: [] }))
    const app = render(<ScenarioTree />)
    let dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 1' }))
    fireEvent.change(dialog.getByRole('textbox', { name: 'Expected SIP responses: Scenario 2' }), { target: { value: 'REGISTER=200\nOPTIONS=200' } })
    fireEvent.change(dialog.getByRole('textbox', { name: 'Metric thresholds (optional): Scenario 2' }), { target: { value: 'p95<=300' } })
    fireEvent.change(dialog.getByRole('textbox', { name: 'Suite name' }), { target: { value: 'Before release' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save suite' }))
    app.unmount()

    render(<ScenarioTree />)
    dialog = await openTestSuite()
    const saved = dialog.getByRole('option', { name: 'Before release' }) as HTMLOptionElement
    fireEvent.change(dialog.getByRole('combobox', { name: 'Saved suites' }), { target: { value: saved.value } })
    expect(dialog.getByRole('textbox', { name: 'Expected SIP responses: Scenario 2' })).toHaveValue('REGISTER=200\nOPTIONS=200')
    expect(mocks.runScenarioTestSuite).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))
    await waitFor(() => expect(mocks.runScenarioTestSuite).toHaveBeenCalledWith(expect.any(String), [
      { scenarioId: 'scenario-2', expectations: ['REGISTER=200', 'OPTIONS=200'], gate: 'p95<=300' },
      { scenarioId: 'scenario-1', expectations: ['INVITE=200'], gate: '' },
    ]))
    expect(await dialog.findByText('Suite complete')).toBeVisible()
  })

  it('does not partially replay a saved suite after one of its scenarios is removed', async () => {
    const app = render(<ScenarioTree />)
    let dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 1' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    fireEvent.change(dialog.getByRole('textbox', { name: 'Suite name' }), { target: { value: 'Two scenarios' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save suite' }))
    app.unmount()

    mocks.listScenarios.mockResolvedValue([{ id: 'scenario-1', name: 'Scenario 1' }])
    render(<ScenarioTree />)
    dialog = await openTestSuite('Scenario 1')
    const saved = dialog.getByRole('option', { name: 'Two scenarios' }) as HTMLOptionElement
    fireEvent.change(dialog.getByRole('combobox', { name: 'Saved suites' }), { target: { value: saved.value } })
    expect(dialog.getByRole('button', { name: 'Run suite' })).toBeDisabled()
    expect(dialog.getByText('Scenario unavailable')).toBeVisible()
    expect(mocks.runScenarioTestSuite).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button', { name: 'Remove Scenario 2' }))
    expect(dialog.getByRole('button', { name: 'Run suite' })).toBeEnabled()
  })

  it('compares saved runs by scenario ID after reopening, even after the order and rules change', async () => {
    function result(suiteId: string, order: string[], firstRun: boolean): Summary {
      return { suiteId, stopped: false, results: order.map((scenarioId) => {
        const first = scenarioId === 'scenario-1'
        const passed = !first || firstRun
        return { scenarioId, state: passed ? 'passed' : 'failed', outcome: { historyError: '', result: new Result({
          execution: 'completed', passed,
          metrics: new Metrics({ asr: first && !firstRun ? 0 : 100, p95: first ? (firstRun ? 120 : 410) : null }),
        }) } }
      }) }
    }
    mocks.runScenarioTestSuite
      .mockImplementationOnce(async (id) => result(id, ['scenario-1', 'scenario-2'], true))
      .mockImplementationOnce(async (id) => result(id, ['scenario-2', 'scenario-1'], false))
      .mockImplementationOnce(async (id) => result(id, ['scenario-2', 'scenario-1'], false))
    const app = render(<ScenarioTree />)
    let dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 1' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    const suiteName = 'Release checks <script>alert(1)</script>'
    fireEvent.change(dialog.getByRole('textbox', { name: 'Suite name' }), { target: { value: suiteName } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save suite' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))
    expect(await dialog.findByText('Suite complete')).toBeVisible()
    fireEvent.click(dialog.getByRole('button', { name: 'Edit suite' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Remove Scenario 1' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 1' }))
    fireEvent.change(dialog.getByRole('textbox', { name: 'Expected SIP responses: Scenario 1' }), { target: { value: 'INVITE=486' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Update suite' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))
    expect(await dialog.findByText('Suite complete')).toBeVisible()
    fireEvent.click(dialog.getByRole('button', { name: 'Run again' }))
    expect(await dialog.findByText('Suite complete')).toBeVisible()
    app.unmount()

    render(<ScenarioTree />)
    dialog = await openTestSuite()
    const saved = dialog.getByRole('option', { name: suiteName }) as HTMLOptionElement
    fireEvent.change(dialog.getByRole('combobox', { name: 'Saved suites' }), { target: { value: saved.value } })
    fireEvent.click(dialog.getByRole('button', { name: 'Compare runs' }))
    const selected = dialog.getByRole('combobox', { name: 'Selected run' })
    const baseline = dialog.getByRole('combobox', { name: 'Baseline run' })
    const oldest = (within(selected).getByRole('option', { name: /^#1 / }) as HTMLOptionElement).value
    const previous = (within(selected).getByRole('option', { name: /^#2 / }) as HTMLOptionElement).value
    expect(baseline).toHaveValue(previous)
    fireEvent.change(selected, { target: { value: previous } })
    expect(baseline).toHaveValue(oldest)
    expect(dialog.getByText('Run order or test conditions changed.')).toBeVisible()
    const table = within(dialog.getByRole('table', { name: 'Suite comparison' }))
    const cells = within(table.getByRole('row', { name: /Scenario 1/ })).getAllByRole('cell')
    expect(cells[0]).toHaveTextContent('PASS')
    expect(cells[0]).toHaveTextContent('120 ms')
    expect(cells[1]).toHaveTextContent('FAIL')
    expect(cells[1]).toHaveTextContent('410 ms')
    expect(cells[1]).toHaveTextContent('0%')
    fireEvent.click(dialog.getByRole('button', { name: 'Save HTML report' }))
    expect(await dialog.findByText('HTML report saved.')).toBeVisible()
    const [[html]] = mocks.saveSuiteComparisonReport.mock.calls
    const report = new DOMParser().parseFromString(html, 'text/html')
    expect(report.title).toContain(suiteName)
    expect(report.querySelector('script')).toBeNull()
    expect(report.querySelector('header')?.textContent).toMatch(/Baseline run: #1.*Selected run: #2/s)
    expect(report.body.textContent).toContain('Run order or test conditions changed.')
    const reportRow = Array.from(report.querySelectorAll<HTMLTableRowElement>('tbody tr')).find((row) => row.querySelector('th')?.textContent === 'Scenario 1')
    expect(reportRow?.cells[1]?.textContent).toContain('PASS')
    expect(reportRow?.cells[1]?.textContent).toContain('INVITE=200')
    expect(reportRow?.cells[2]?.textContent).toContain('FAIL')
    expect(reportRow?.cells[2]?.textContent).toContain('INVITE=486')
    expect(report.querySelector('code[hidden]')).toBeNull()
    fireEvent.change(selected, { target: { value: oldest } })
    expect(baseline).toHaveValue('')
    expect(dialog.getByRole('button', { name: 'Save HTML report' })).toBeDisabled()
    expect(baseline).toBeEnabled()
    fireEvent.change(baseline, { target: { value: previous } })
    expect(baseline).toHaveValue(previous)
    expect(mocks.runScenarioTestSuite).toHaveBeenCalledTimes(3)
  })

  it('rejects malformed saved suites without exposing a partial replay', async () => {
    localStorage.setItem('teleflow-test-suites', JSON.stringify([
      { id: 'safe', name: 'Apparently valid', selection: [{ id: 'scenario-1', name: 'Scenario 1', expectations: 'INVITE=200', gate: '' }] },
      null,
    ]))
    render(<ScenarioTree />)
    const dialog = await openTestSuite()
    expect(dialog.getByRole('alert')).toHaveTextContent('Could not load saved suites')
    expect(dialog.queryByRole('option', { name: 'Apparently valid' })).not.toBeInTheDocument()
    expect(mocks.runScenarioTestSuite).not.toHaveBeenCalled()
  })

  it('runs saved scenarios in selection order and reconciles missed progress with the summary', async () => {
    mocks.isDirty = true
    const save = Promise.withResolvers<void>()
    const suite = Promise.withResolvers<Summary>()
    mocks.saveNow.mockReturnValueOnce(save.promise)
    mocks.runScenarioTestSuite.mockReturnValueOnce(suite.promise)
    render(<ScenarioTree />)

    const dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 1' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Remove Scenario 1' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 1' }))

    const order = within(dialog.getByRole('list', { name: 'Run order' })).getAllByRole('listitem')
    expect(within(order[0]).getByText('Scenario 2')).toBeVisible()
    expect(within(order[1]).getByText('Scenario 1')).toBeVisible()
    fireEvent.change(dialog.getByRole('textbox', { name: 'Expected SIP responses: Scenario 2' }), { target: { value: ' invite=486 \n\n OPTIONS=200 ' } })
    fireEvent.change(dialog.getByRole('textbox', { name: 'Metric thresholds (optional): Scenario 2' }), { target: { value: ' p95<=300 ' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))

    expect(await dialog.findByText('Saving current changes…')).toBeVisible()
    expect(mocks.runScenarioTestSuite).not.toHaveBeenCalled()
    save.resolve()

    await waitFor(() => expect(mocks.runScenarioTestSuite).toHaveBeenCalledWith(expect.any(String), [
      { scenarioId: 'scenario-2', expectations: ['invite=486', 'OPTIONS=200'], gate: 'p95<=300' },
      { scenarioId: 'scenario-1', expectations: ['INVITE=200'], gate: '' },
    ]))
    expect(mocks.loadScenario.mock.calls).toEqual([['scenario-2'], ['scenario-1']])
    expect(mocks.saveScenario).not.toHaveBeenCalled()
    const [suiteId] = mocks.runScenarioTestSuite.mock.calls[0]
    const [first, second] = suiteResultRows()

    emitSuiteStep('old-suite', 0, { scenarioId: 'scenario-2', state: 'running' })
    expect(first.getByText('Queued')).toBeVisible()
    emitSuiteStep(suiteId, 0, { scenarioId: 'scenario-2', state: 'running' })
    expect(first.getByText('Running')).toBeVisible()
    expect(second.getByText('Queued')).toBeVisible()

    await act(async () => suite.resolve({ suiteId, stopped: false, results: [
      { scenarioId: 'scenario-2', state: 'failed', outcome: { historyError: '', result: new Result({
        execution: 'completed',
        checks: [
          new Check({ method: 'INVITE', code: 486, observedCodes: [180, 200] }),
          new Check({ method: 'OPTIONS', code: 200, observedCodes: [200], passed: true }),
        ],
        gates: [
          new GateCheck({ metric: 'p95', operator: '<=', limit: 300, actual: 410 }),
          new GateCheck({ metric: 'mos', operator: '>=', limit: 4, actual: null }),
          new GateCheck({ metric: 'asr', operator: '>=', limit: 99, actual: 0 }),
          new GateCheck({ metric: 'loss', operator: '<=', limit: 5, actual: 8, reason: 'incomplete RTP coverage: 1/2 eligible windows' }),
          new GateCheck({ metric: 'jitter', operator: '<=', limit: 20, actual: null, reason: 'incomplete RTP coverage: 0/2 eligible windows' }),
        ],
      }) } },
      { scenarioId: 'scenario-1', state: 'passed', outcome: { historyError: '', result: new Result({ execution: 'completed', passed: true }) } },
    ] }))

    emitSuiteStep(suiteId, 0, { scenarioId: 'scenario-2', state: 'running' })
    expect(dialog.getByText('Suite complete')).toBeVisible()
    const [failed, passed] = suiteResultRows()
    expect(failed.getByText('FAIL')).toBeVisible()
    expect(failed.getByText('INVITE 486')).toBeVisible()
    expect(failed.getByText(/Observed: 180, 200/)).toBeVisible()
    expect(failed.getByText('p95<=300 ms')).toBeVisible()
    expect(failed.getByText(/Observed: 410 ms/)).toBeVisible()
    expect(failed.getAllByText(/Observed: No samples/)).toHaveLength(2)
    expect(failed.getByText(/Observed: 0%/)).toBeVisible()
    expect(failed.getByText('incomplete RTP coverage: 1/2 eligible windows')).toBeVisible()
    expect(failed.getByText('incomplete RTP coverage: 0/2 eligible windows')).toBeVisible()
    expect(failed.queryByText('OPTIONS 200')).not.toBeInTheDocument()
    expect(passed.getByText('PASS')).toBeVisible()
  })

  it('keeps each suite row’s call failure reason and timing with its scenario', async () => {
    mocks.runScenarioTestSuite.mockImplementationOnce(async (suiteId) => ({ suiteId, stopped: false, results: [
      { scenarioId: 'scenario-1', state: 'failed', outcome: { historyError: '', result: new Result({
        execution: 'completed',
        callChecks: [{
          rule: 'CALL TX INVITE -> RX INVITE=200 <= 500ms -> TX ACK',
          passed: false, calls: 2, passedCalls: 1,
          failures: [{
            callId: 'slow-setup', instance: 'caller-2', step: 'RX INVITE=200',
            elapsedMs: 632, limitMs: 500, reason: 'Response arrived too late',
          }],
        }],
      }) } },
      { scenarioId: 'scenario-2', state: 'failed', outcome: { historyError: '', result: new Result({
        execution: 'completed',
        callChecks: [{
          rule: 'CALL RX INVITE -> TX INVITE=180 <= 250ms -> TX INVITE=200',
          passed: false, calls: 1, passedCalls: 0,
          failures: [{
            callId: 'early-answer', instance: 'callee-1', step: 'TX INVITE=180', observed: 'TX INVITE=200',
            elapsedMs: 0, limitMs: 250, reason: 'A later step arrived out of order',
          }],
        }],
      }) } },
    ] }))
    render(<ScenarioTree />)
    const dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 1' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))
    expect(await dialog.findByText('Suite complete')).toBeVisible()

    const [first, second] = suiteResultRows()
    expect(first.getByText('1 / 2 calls passed')).toBeVisible()
    expect(first.getByText('caller-2')).toBeVisible()
    expect(first.getByText('slow-setup')).toBeVisible()
    expect(first.getByText('Response arrived too late')).toBeVisible()
    expect(first.getByText('632 ms')).toBeVisible()
    expect(first.getByText('500 ms')).toBeVisible()
    expect(first.queryByText('A later step arrived out of order')).not.toBeInTheDocument()
    expect(second.getByText('TX INVITE=180')).toBeVisible()
    expect(second.getByText('TX INVITE=200')).toBeVisible()
    expect(second.getByText('A later step arrived out of order')).toBeVisible()
    expect(second.getByText('0 ms')).toBeVisible()
    expect(second.getByText('250 ms')).toBeVisible()
    expect(second.queryByText('632 ms')).not.toBeInTheDocument()
  })

  it('does not start or rewrite a suite when a selected linked profile has changed', async () => {
    mocks.loadScenario.mockResolvedValueOnce({
      id: 'scenario-2',
      name: 'Scenario 2',
      flow_data: JSON.stringify({
        nodes: [{ id: 'trunk', type: 'trunk', data: { pbxInstanceId: 'pbx-1', pbxHost: '192.0.2.25', pbxPort: '5070', pbxTransport: 'TCP' } }],
        edges: [],
      }),
    })
    render(<ScenarioTree />)

    const dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent(/Scenario 2.*PBX.*save/i)
    expect(mocks.runScenarioTestSuite).not.toHaveBeenCalled()
    expect(mocks.saveScenario).not.toHaveBeenCalled()
  })

  it.each([
    { field: 'tlsServerName', stored: 'old-pbx.example.test' },
    { field: 'tlsCaFile', stored: '/certs/old-trust.pem' },
    { field: 'tlsCertFile', stored: '/certs/old-listener.pem' },
    { field: 'tlsKeyFile', stored: '/certs/old-listener.key' },
    { field: 'srtp', stored: false },
    { field: 'natBindIp', stored: undefined },
    { field: 'natSipIp', stored: '2001:db8::20' },
    { field: 'natSipPort', stored: '5081' },
    { field: 'natMediaIp', stored: '198.51.100.24' },
    { field: 'natSymmetricRtp', stored: false },
  ])('blocks a suite when the linked profile differs only in $field', async ({ field, stored }) => {
    const natSettings = {
      natBindIp: '127.0.0.1',
      natSipIp: '2001:db8::12',
      natSipPort: '5080',
      natMediaIp: '198.51.100.25',
      natSymmetricRtp: true,
    }
    mocks.pbxInstances = [{
      id: 'pbx-1',
      name: 'Secure PBX',
      host: 'sip.example.test',
      port: '5061',
      transport: 'TLS',
      registerInterval: '300',
      tlsServerName: 'pbx.example.test',
      tlsCaFile: '/certs/trust.pem',
      tlsCertFile: '/certs/listener.pem',
      tlsKeyFile: '/certs/listener.key',
      srtp: true,
      ...natSettings,
    }]
    mocks.loadScenario.mockResolvedValueOnce({
      flow_data: JSON.stringify({
        nodes: [{
          id: 'trunk-pool',
          type: 'trunkPool',
          data: {
            serverId: 'pbx-1',
            pbxHost: 'sip.example.test',
            pbxPort: '5061',
            pbxTransport: 'TLS',
            tlsServerName: 'pbx.example.test',
            tlsCaFile: '/certs/trust.pem',
            tlsCertFile: '/certs/listener.pem',
            tlsKeyFile: '/certs/listener.key',
            srtp: true,
            ...natSettings,
            [field]: stored,
          },
        }],
        edges: [],
      }),
    })
    mocks.runScenarioTestSuite.mockImplementationOnce(async (suiteId) => ({ suiteId, stopped: false, results: [] }))
    render(<ScenarioTree />)
    const dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent(/Scenario 2.*PBX.*save/i)
    expect(mocks.runScenarioTestSuite).not.toHaveBeenCalled()
    expect(mocks.saveScenario).not.toHaveBeenCalled()
  })

  it('runs a suite whose saved TLS and NAT settings are equivalent to the linked profile', async () => {
    mocks.pbxInstances = [{
      id: 'pbx-1',
      name: 'Secure PBX',
      host: 'sip.example.test',
      port: '5061',
      transport: 'TLS',
      registerInterval: '300',
      tlsCertFile: '/certs/listener.pem',
      tlsKeyFile: '/certs/listener.key',
      srtp: false,
      natSipIp: '2001:db8::12',
      natSipPort: '5080',
    }]
    mocks.loadScenario.mockResolvedValueOnce({
      flow_data: JSON.stringify({
        nodes: [{
          id: 'phone-1',
          type: 'phone',
          data: {
            pbxInstanceId: 'pbx-1',
            pbxHost: 'SIP.example.test',
            pbxTransport: 'tls',
            tlsCertFile: '/certs/listener.pem',
            tlsKeyFile: '/certs/listener.key',
            natSipIp: ' 2001:0DB8:0000::12 ',
            natSipPort: ' 05080 ',
            natMediaIp: '',
            natSymmetricRtp: false,
          },
        }],
        edges: [],
      }),
    })
    mocks.runScenarioTestSuite.mockImplementationOnce(async (suiteId) => ({ suiteId, stopped: false, results: [] }))
    render(<ScenarioTree />)
    const dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))

    expect(await dialog.findByText('Suite complete')).toBeVisible()
    expect(mocks.saveScenario).not.toHaveBeenCalled()
  })

  it('keeps the dialog open while stopping and shows which scenarios were not run', async () => {
    const suite = Promise.withResolvers<Summary>()
    mocks.runScenarioTestSuite.mockReturnValueOnce(suite.promise)
    mocks.stopScenarioTestSuite.mockResolvedValueOnce(undefined)
    render(<ScenarioTree />)

    const dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 1' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))
    fireEvent.click(await dialog.findByRole('button', { name: 'Stop suite' }))

    const [suiteId] = mocks.runScenarioTestSuite.mock.calls[0]
    expect(mocks.stopScenarioTestSuite).toHaveBeenCalledWith(suiteId)
    expect(dialog.getByText('Stopping suite…')).toBeVisible()
    expect(dialog.getByRole('button', { name: 'Close' })).toBeDisabled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: 'Test suite' })).toBeVisible()

    await act(async () => suite.resolve({ suiteId, stopped: true, results: [
      { scenarioId: 'scenario-1', state: 'stopped', outcome: { historyError: '', result: new Result({ execution: 'stopped' }) } },
      { scenarioId: 'scenario-2', state: 'not-run' },
    ] }))

    const [first, second] = suiteResultRows()
    expect(first.getByText('Stopped')).toBeVisible()
    expect(second.getByText('Not run')).toBeVisible()
    expect(dialog.getByText('Suite stopped')).toBeVisible()
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Test suite' })).not.toBeInTheDocument()
  })

  it('creates an empty scenario and saves the current one first', async () => {
    mocks.isDirty = true
    vi.mocked(showCreateScenarioModal).mockResolvedValueOnce({ kind: 'empty', name: 'Scenario 3' })
    mocks.createScenario.mockResolvedValue({ id: 'scenario-3', name: 'Scenario 3' })

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getByRole('button', { name: 'New Scenario' }))

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
      expect(mocks.createScenario).toHaveBeenCalledWith('Scenario 3')
      expect(mocks.createScenarioFromTemplate).not.toHaveBeenCalled()
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/flow/$id',
        params: { id: 'scenario-3' },
        search: { name: 'Scenario 3' },
      })
    })
  })

  it('creates an IVR handoff with the entered settings only after saving the current scenario', async () => {
    mocks.isDirty = true
    const { promise: pendingSave, resolve: completeSave } = Promise.withResolvers<void>()
    mocks.saveNow.mockReturnValueOnce(pendingSave)
    mocks.createScenarioFromTemplate.mockResolvedValue('scenario-ivr')

    render(<ScenarioTree />, { wrapper: OverlayProvider })

    await screen.findByText('Scenario 2')
    fireEvent.click(screen.getByRole('button', { name: 'New Scenario' }))
    const modal = within(await screen.findByRole('dialog', { name: 'Create Scenario' }))
    fireEvent.change(modal.getByLabelText('Scenario type'), { target: { value: 'ivr-handoff' } })
    const fields = {
      'Scenario name': ' Lab IVR ',
      'PBX host': 'lab-pbx.example.test',
      'PBX port': '5070',
      'Transport': 'tcp',
      'IVR target number': '300',
      'Caller number': '200',
      'Extension': '340',
      'DTMF digit': '4',
      'DTMF mode': 'sip-info',
      'Auth ID (optional)': 'lab-account',
      'Auth password (optional)': ' lab password ',
    }
    for (const [label, value] of Object.entries(fields)) {
      fireEvent.change(modal.getByLabelText(label), { target: { value } })
    }
    expect(modal.getByLabelText('Auth password (optional)')).toHaveAttribute('type', 'password')
    fireEvent.click(modal.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(mocks.saveNow).toHaveBeenCalledOnce())
    expect(mocks.createScenarioFromTemplate).not.toHaveBeenCalled()
    completeSave()

    await waitFor(() => {
      expect(mocks.createScenarioFromTemplate).toHaveBeenCalledWith({
        kind: 'ivr-handoff',
        name: 'Lab IVR',
        pbxHost: 'lab-pbx.example.test',
        pbxPort: 5070,
        transport: 'tcp',
        targetNumber: '300',
        callerNumber: '200',
        extension: '340',
        digit: '4',
        dtmfMode: 'sip-info',
        authId: 'lab-account',
        authPassword: ' lab password ',
      })
      expect(mocks.createScenario).not.toHaveBeenCalled()
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/flow/$id',
        params: { id: 'scenario-ivr' },
        search: { name: 'Lab IVR' },
      })
    })
  })

  it.each([
    { kind: 'busy-failover', template: 'Busy failover', ringSeconds: undefined },
    { kind: 'no-answer-failover', template: 'No-answer failover', ringSeconds: 17 },
  ])('creates $template using the entered PBX route', async ({ kind, template, ringSeconds }) => {
    mocks.createScenarioFromTemplate.mockResolvedValue('scenario-failover')

    render(<ScenarioTree />, { wrapper: OverlayProvider })

    await screen.findByText('Scenario 2')
    fireEvent.click(screen.getByRole('button', { name: 'New Scenario' }))
    const modal = within(await screen.findByRole('dialog', { name: 'Create Scenario' }))
    expect(modal.queryByRole('option', { name: template })).toBeInTheDocument()
    fireEvent.change(modal.getByLabelText('Scenario type'), { target: { value: kind } })

    expect(modal.getByLabelText('Primary extension')).toBeInvalid()
    expect(modal.getByLabelText('Backup extension')).toBeInvalid()
    expect(modal.getByLabelText('Primary auth password (optional)')).toHaveAttribute('type', 'password')
    expect(modal.getByLabelText('Backup auth password (optional)')).toHaveAttribute('type', 'password')
    const fields = {
      'Scenario name': ' Lab failover ',
      'PBX host': 'lab-pbx.example.test',
      'PBX port': '5070',
      'Transport': 'tcp',
      'Target number': '300',
      'Caller number': '200',
      'Primary extension': '310',
      'Backup extension': '340',
      'Primary auth ID (optional)': ' primary-account ',
      'Primary auth password (optional)': ' primary password ',
      'Backup auth ID (optional)': ' backup-account ',
      'Backup auth password (optional)': ' backup password ',
    }
    for (const [label, value] of Object.entries(fields)) {
      fireEvent.change(modal.getByLabelText(label), { target: { value } })
    }
    if (ringSeconds === undefined) {
      expect(modal.queryByLabelText('Minimum ring time (seconds)')).not.toBeInTheDocument()
    } else {
      const ringTime = modal.getByLabelText('Minimum ring time (seconds)')
      expect(ringTime).toHaveValue(5)
      for (const value of ['0', '1.5', '61']) {
        fireEvent.change(ringTime, { target: { value } })
        expect(ringTime).toBeInvalid()
      }
      fireEvent.change(ringTime, { target: { value: String(ringSeconds) } })
    }
    fireEvent.click(modal.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(mocks.createScenarioFromTemplate).toHaveBeenCalledWith({
      kind,
      name: 'Lab failover',
      pbxHost: 'lab-pbx.example.test',
      pbxPort: 5070,
      transport: 'tcp',
      targetNumber: '300',
      callerNumber: '200',
      primaryExtension: '310',
      extension: '340',
      primaryAuthId: 'primary-account',
      primaryAuthPassword: ' primary password ',
      authId: 'backup-account',
      authPassword: ' backup password ',
      ...(ringSeconds === undefined ? {} : { ringSeconds }),
    }))
  })

  it('renders the new scenario button as an icon-only action', async () => {
    render(<ScenarioTree />)

    const createButton = await screen.findByRole('button', { name: 'New Scenario' })
    const sortButton = screen.getByRole('button', { name: 'Sort scenarios' })

    expect(createButton.className).toContain('h-8')
    expect(createButton.className).toContain('w-8')
    expect(createButton.className).toContain('border-transparent')
    expect(createButton.className).toContain('hover:bg-card')
    expect(createButton).not.toHaveTextContent('New Scenario')
    expect(sortButton.className).toContain('h-8')
    expect(sortButton.className).toContain('w-8')
  })

  it('uses Korean copy for primary scenario actions when Korean locale is selected', async () => {
    mocks.locale = 'ko'

    render(<ScenarioTree />)

    const createButton = await screen.findByRole('button', { name: '새 시나리오' })
    const sortButton = screen.getByRole('button', { name: '시나리오 정렬' })

    expect(createButton).toHaveAttribute('title', '새 시나리오')
    expect(sortButton).toHaveAttribute('title', '시나리오 정렬 (수정일 (최신순))')
    expect(screen.getAllByTitle('저장 상태: 저장됨').length).toBeGreaterThan(0)
  })

  it('opens a sort dropdown and applies the selected sort criteria', async () => {
    mocks.currentScenarioId = 'scenario-1'
    mocks.listScenarios.mockResolvedValue([
      {
        id: 'scenario-1',
        name: 'Charlie',
        created_at: '2026-04-09T09:00:00Z',
        updated_at: '2026-04-09T12:00:00Z',
      },
      {
        id: 'scenario-2',
        name: 'Alpha',
        created_at: '2026-04-09T09:30:00Z',
        updated_at: '2026-04-09T11:00:00Z',
      },
      {
        id: 'scenario-3',
        name: 'Bravo',
        created_at: '2026-04-09T10:00:00Z',
        updated_at: '2026-04-09T10:30:00Z',
      },
    ])

    render(<ScenarioTree />)

    const sortButton = screen.getByRole('button', { name: 'Sort scenarios' })
    await screen.findByText('Charlie')
    const getScenarioNames = () => screen.getAllByText(/^(Charlie|Alpha|Bravo)$/).map((node) => node.textContent)

    const openSortMenu = () => {
      fireEvent.pointerDown(sortButton, { button: 0 })
    }

    const selectSortMode = async (label: string) => {
      openSortMenu()
      fireEvent.click(await screen.findByRole('menuitemradio', { name: label }))
    }

    expect(getScenarioNames()).toEqual(['Charlie', 'Alpha', 'Bravo'])
    expect(sortButton).toHaveAttribute('title', 'Sort scenarios (Updated (Newest))')

    openSortMenu()
    expect(await screen.findByRole('menuitemradio', { name: 'Updated (Newest)' })).toHaveAttribute('data-state', 'checked')
    expect(screen.getByRole('menuitemradio', { name: 'Created (Oldest)' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Updated (Newest)' }))

    await selectSortMode('Name (A-Z)')
    expect(getScenarioNames()).toEqual(['Alpha', 'Bravo', 'Charlie'])
    expect(sortButton).toHaveAttribute('title', 'Sort scenarios (Name (A-Z))')

    await selectSortMode('Name (Z-A)')
    expect(getScenarioNames()).toEqual(['Charlie', 'Bravo', 'Alpha'])

    await selectSortMode('Updated (Oldest)')
    expect(getScenarioNames()).toEqual(['Bravo', 'Alpha', 'Charlie'])

    await selectSortMode('Created (Newest)')
    expect(getScenarioNames()).toEqual(['Bravo', 'Alpha', 'Charlie'])

    await selectSortMode('Created (Oldest)')
    expect(getScenarioNames()).toEqual(['Charlie', 'Alpha', 'Bravo'])
  })

  it('renders the selected scenario name with stronger font weight', async () => {
    render(<ScenarioTree />)

    const activeScenario = await screen.findByText('Scenario 1')
    const inactiveScenario = screen.getByText('Scenario 2')

    expect(activeScenario.className).toContain('font-semibold')
    expect(inactiveScenario.className).not.toContain('font-semibold')
  })

  it.each(['empty', 'local-dtmf'] as const)('does not create a %s scenario when saving the current one fails', async (kind) => {
    mocks.isDirty = true
    mocks.saveNow.mockRejectedValue(new Error('save failed'))
    vi.mocked(showCreateScenarioModal).mockResolvedValueOnce({ kind, name: 'Scenario 3' })

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getByRole('button', { name: 'New Scenario' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('save failed')))
    expect(mocks.createScenario).not.toHaveBeenCalled()
    expect(mocks.createScenarioFromTemplate).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('does not delete when user cancels the delete confirmation', async () => {
    mocks.showConfirmModal.mockResolvedValue(false)

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getAllByTitle('Delete')[0])

    await waitFor(() => {
      expect(mocks.showConfirmModal).toHaveBeenCalled()
    })
    expect(mocks.deleteScenario).not.toHaveBeenCalled()
  })

  it('deletes when user confirms the delete confirmation', async () => {
    mocks.showConfirmModal.mockResolvedValue(true)

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getAllByTitle('Delete')[0])

    await waitFor(() => {
      expect(mocks.deleteScenario).toHaveBeenCalledWith('scenario-1')
      expect(mocks.clearScenarioSession).toHaveBeenCalledWith('scenario-1')
    })
  })

  it('refreshes the dashboard rows and totals after sidebar rename and delete', async () => {
    mocks.currentScenarioId = ''
    let scenarios = [{ id: 'lab', name: 'Lab PBX', created_at: '2026-04-09T09:00:00Z', updated_at: '2026-04-09T09:00:00Z' }]
    mocks.listScenarios.mockImplementation(async () => scenarios)
    mocks.listRecentTestRuns.mockImplementation(async () => scenarios.map(({ id, name }) => ({
      id: 4, scenarioId: id, scenarioName: name, finishedAt: Date.UTC(2026, 3, 9), passed: false, execution: 'completed',
      asr: 0, p95: null, mos: null,
    })))
    mocks.showTextInputModal.mockResolvedValue('Lab PBX renamed')
    mocks.renameScenario.mockImplementation(async (id: string, name: string) => {
      scenarios = scenarios.map((scenario) => scenario.id === id ? { ...scenario, name } : scenario)
    })
    mocks.showConfirmModal.mockResolvedValue(true)
    mocks.deleteScenario.mockImplementation(async (id: string) => {
      scenarios = scenarios.filter((scenario) => scenario.id !== id)
    })
    render(<FlowEmptyShell />)

    const table = await screen.findByRole('table', { name: 'Recent SIP tests' })
    expect(within(table).getByRole('link', { name: 'Lab PBX' })).toBeVisible()
    const sidebar = screen.getByRole('complementary', { name: 'Scenario' })
    fireEvent.click(await within(sidebar).findByTitle('Rename'))
    expect(await screen.findByRole('link', { name: 'Lab PBX renamed' })).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Lab PBX' })).not.toBeInTheDocument()

    fireEvent.click(await within(sidebar).findByTitle('Delete'))
    expect(await screen.findByText('No saved tests yet.')).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Lab PBX renamed' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Failed runs\s*0/ })).toBeDisabled()
  })

  it('saves the current scenario before switching to another one', async () => {
    mocks.isDirty = true

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getAllByText('Scenario 2')[0])

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
      expect(mocks.setLastOpenedScenario).toHaveBeenCalledWith('scenario-2', 'Scenario 2')
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/flow/$id',
        params: { id: 'scenario-2' },
        search: { name: 'Scenario 2' },
      })
    })
  })

  it('does not switch scenarios when saving the current one fails', async () => {
    mocks.isDirty = true
    mocks.saveNow.mockRejectedValue(new Error('save failed'))

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getAllByText('Scenario 2')[0])

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
    })
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('runs a scenario directly from the row action without switching selection', async () => {
    mocks.isDirty = true

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getAllByTitle('Run scenario')[1])

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
      expect(mocks.loadScenario).toHaveBeenCalledWith('scenario-2')
      expect(mocks.saveScenario).toHaveBeenCalledWith('scenario-2', expect.any(String))
      expect(mocks.showExecutionTimeline).toHaveBeenCalledTimes(1)
      expect(mocks.resetExecution).toHaveBeenCalledWith({ clearInspection: false })
      expect(mocks.startScenario).toHaveBeenCalledWith('scenario-2')
    })
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('does not run a scenario when saving the current flow fails first', async () => {
    mocks.isDirty = true
    mocks.saveNow.mockRejectedValue(new Error('save failed'))

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getAllByTitle('Run scenario')[1])

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
    })
    expect(mocks.showExecutionTimeline).not.toHaveBeenCalled()
    expect(mocks.resetExecution).not.toHaveBeenCalled()
    expect(mocks.startScenario).not.toHaveBeenCalled()
  })

  it('snapshots the sole configured TLS PBX with NAT overrides before running a non-current scenario row', async () => {
    mocks.currentScenarioId = 'scenario-1'
    mocks.isDirty = false
    mocks.pbxInstances = [{
      id: 'pbx-1',
      name: 'Secure PBX',
      host: 'sip.example.test',
      port: '',
      transport: 'TLS',
      registerInterval: '300',
      tlsServerName: 'pbx.example.test',
      tlsCaFile: '/certs/trust.pem',
      tlsCertFile: '/certs/listener.pem',
      tlsKeyFile: '/certs/listener.key',
      srtp: true,
      natBindIp: '127.0.0.1',
      natSipIp: '192.0.2.44',
      natSipPort: '5080',
      natMediaIp: '192.0.2.45',
      natSymmetricRtp: true,
    }]
    mocks.loadScenario.mockResolvedValue({
      id: 'scenario-2',
      name: 'Scenario 2',
      flow_data: JSON.stringify({
        nodes: [
          {
            id: 'start-2',
            type: 'sipInstance',
            position: { x: 0, y: 0 },
            data: {
              label: '1000',
              dn: '1000',
              register: true,
            },
          },
        ],
        edges: [],
      }),
    })

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getAllByTitle('Run scenario')[1])

    await waitFor(() => {
      expect(mocks.saveScenario).toHaveBeenCalledTimes(1)
      expect(mocks.startScenario).toHaveBeenCalledWith('scenario-2')
    })

    const savedFlow = JSON.parse(mocks.saveScenario.mock.calls[0][1])
    expect(savedFlow.nodes[0].data).toMatchObject({
      pbxInstanceId: 'pbx-1',
      serverId: 'pbx-1',
      pbxHost: 'sip.example.test',
      pbxPort: '5061',
      pbxTransport: 'TLS',
      tlsServerName: 'pbx.example.test',
      tlsCaFile: '/certs/trust.pem',
      tlsCertFile: '/certs/listener.pem',
      tlsKeyFile: '/certs/listener.key',
      srtp: true,
      registerIntervalSeconds: 300,
      natBindIp: '127.0.0.1',
      natSipIp: '192.0.2.44',
      natSipPort: '5080',
      natMediaIp: '192.0.2.45',
      natSymmetricRtp: true,
    })
  })

  it('runs a trunk pool against its saved lab peer even with a default PBX configured', async () => {
    mocks.loadScenario.mockResolvedValue({
      id: 'scenario-2',
      name: 'Scenario 2',
      flow_data: JSON.stringify({
        nodes: [
          {
            id: 'lab-trunk',
            type: 'trunkPool',
            position: { x: 0, y: 0 },
            data: {
              register: false,
              cps: '2',
              maxCall: '10',
              concurrencyCall: '2',
              pbxHost: 'isolated-pbx.example.test',
              pbxPort: '5080',
              pbxTransport: 'TCP',
            },
          },
        ],
        edges: [],
      }),
    })

    render(<ScenarioTree />)

    await screen.findByText('Scenario 2')
    fireEvent.click(screen.getAllByTitle('Run scenario')[1])

    await waitFor(() => expect(mocks.startScenario).toHaveBeenCalledWith('scenario-2'))
    const savedFlow = JSON.parse(mocks.saveScenario.mock.calls[0][1])
    expect(savedFlow.nodes[0].data).toMatchObject({
      pbxHost: 'isolated-pbx.example.test',
      pbxPort: '5080',
      pbxTransport: 'TCP',
    })
    expect(savedFlow.nodes[0].data).not.toHaveProperty('pbxInstanceId')
  })

  it('blocks a non-current scenario row run with PBX-specific validation copy', async () => {
    mocks.currentScenarioId = 'scenario-1'
    mocks.isDirty = false
    mocks.pbxInstances = []
    mocks.loadScenario.mockResolvedValue({
      id: 'scenario-2',
      name: 'Scenario 2',
      flow_data: JSON.stringify({
        nodes: [
          {
            id: 'start-2',
            type: 'sipInstance',
            position: { x: 0, y: 0 },
            data: {
              label: '1000',
              dn: '1000',
              register: true,
            },
          },
        ],
        edges: [],
      }),
    })

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getAllByTitle('Run scenario')[1])

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith('Required fields missing', {
        description: 'Phone 1000 requires PBX setting',
      })
    })
    expect(mocks.saveScenario).not.toHaveBeenCalled()
    expect(mocks.startScenario).not.toHaveBeenCalled()
  })

  it('stops the running scenario from the matching row action', async () => {
    mocks.executionStatus = 'running'
    mocks.activeExecutionScenarioId = 'scenario-2'

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getAllByTitle('Stop scenario')[0])

    await waitFor(() => {
      expect(mocks.stopScenario).toHaveBeenCalled()
      expect(mocks.syncEngineRunningState).toHaveBeenCalledWith(false, null, undefined, {
        recordLastResult: false,
        clearInspection: true,
      })
    })
    expect(mocks.showExecutionTimeline).not.toHaveBeenCalled()
  })

  it('renders per-scenario save status indicators from the store map', async () => {
    mocks.saveStatusByScenarioId = {
      'scenario-1': 'modified',
      'scenario-2': 'saving',
    }

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')

    expect(screen.getAllByTitle('Current scenario')).toHaveLength(1)
    expect(screen.getByText('Scenario 1').closest('[aria-current="true"]')).toBeInTheDocument()
    expect(screen.getByTitle('Save status: unsaved changes')).toBeInTheDocument()
    expect(screen.getByTitle('Save status: saving')).toBeInTheDocument()
  })
})
