import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { OverlayProvider } from 'overlay-kit'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as WailsRuntime from '@wailsio/runtime'
import { getRegisterOverlay, pinRegisterProfile, setDefaultRegisterProfile } from '@/features/register-profiles/overlay-store'
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store'
import { chooseOption } from '@/test/choose-option'
import { useSuiteRunStore } from '../store/suite-run-store'

import { ScenarioTree } from './scenario-tree'
import { showCreateScenarioModal } from './create-scenario-modal'
import { FlowEmptyShell } from '@/routes/flow.index'
import { Check, GateCheck, Metrics, Result } from '../../../../bindings/teleflow/internal/app/execution/sipcheck/models'
import type { Item, Step, Summary } from '../../../../bindings/teleflow/internal/app/execution/testsuite/models'

const storage = vi.hoisted(() => {
  const entries = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value) },
    removeItem: (key: string) => { entries.delete(key) },
  })
  return entries
})

afterAll(() => vi.unstubAllGlobals())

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
  resetForFlowRoot: vi.fn(),
  listRecentTestRuns: vi.fn(),
  listBuiltInChecks: vi.fn(),
  listRegisterProfiles: vi.fn(),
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
  saveScenarioTestReport: vi.fn(),
  showTextInputModal: vi.fn<(...args: any[]) => Promise<string | null>>(),
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('@tanstack/react-router', async (original) => ({
  ...await original<typeof import('@tanstack/react-router')>(),
  createFileRoute: () => (config: unknown) => config,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => mocks.navigate,
}))

vi.mock('../../../../bindings/teleflow/apps/app/desktop/app', () => ({
  ListRecentTestRuns: mocks.listRecentTestRuns,
  ListBuiltInChecks: mocks.listBuiltInChecks,
  GetWorkspaces: async () => ({ activeId: 'default', workspaces: [{ id: 'default', name: 'Default', production: false }] }),
  ListRegisterProfiles: mocks.listRegisterProfiles,
  CreateScenarioFromTemplate: mocks.createScenarioFromTemplate,
}))

vi.mock('../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding', () => ({
  RunScenarioTestSuite: mocks.runScenarioTestSuite,
  StopScenarioTestSuite: mocks.stopScenarioTestSuite,
  SaveSuiteComparisonReport: mocks.saveSuiteComparisonReport,
  SaveScenarioTestReport: mocks.saveScenarioTestReport,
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

vi.mock('@/layouts/store/workspace-panel-store', async (original) => {
  const store = await original<typeof import('@/layouts/store/workspace-panel-store')>()
  return {
    ...store,
    useWorkspacePanelActions: () => ({
      ...store.useWorkspacePanelActions(),
      showExecutionTimeline: mocks.showExecutionTimeline,
      setLastOpenedScenario: mocks.setLastOpenedScenario,
      resetForFlowRoot: mocks.resetForFlowRoot,
    }),
    useWorkspaceLastOpenedScenarioId: () => mocks.lastOpenedScenarioId,
  }
})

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
  const table = within(screen.getByRole('table', { name: 'Suite results' }))
  return table.getAllByRole('row').slice(1).map((row) => within(row))
}

describe('ScenarioTree flow persistence', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    storage.clear()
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
    mocks.listRegisterProfiles.mockReset().mockResolvedValue([])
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
    mocks.saveScenarioTestReport.mockReset()
    mocks.saveSuiteComparisonReport.mockReset()
    mocks.saveSuiteComparisonReport.mockResolvedValue('/reports/suite-comparison.html')
    suiteListeners.clear()
    useSuiteRunStore.setState({ run: null, error: '' })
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

  it('guides the first call through the local-only suite and links its own saved verdict', async () => {
    mocks.currentScenarioId = ''
    mocks.listRecentTestRuns.mockResolvedValue([])
    mocks.listScenarios.mockResolvedValue([starterAudio])
    mocks.listBuiltInChecks.mockResolvedValue(starterCatalog)
    mocks.runScenarioTestSuite.mockImplementation(async (suiteId) => ({
      suiteId, stopped: false, results: [{
        scenarioId: starterAudio.id, state: 'passed', outcome: {
          testRunId: 42, historyError: '', result: Result.createFrom({
            passed: true, execution: 'completed', callChecks: [
              { rule: 'CALL TX INVITE -> RX INVITE=200 -> TX ACK', passed: true, calls: 1, passedCalls: 1 },
              { rule: 'LINK \"caller\" -> \"receiver\" BY TOKEN TO 200 AUDIO', passed: true, calls: 1, passedCalls: 1, links: [{
                passed: true, outboundAudio: { status: 'audible', nonSilentPackets: 45 },
                inboundAudio: { status: 'audible', nonSilentPackets: 39 },
              }] },
            ],
          }),
        },
      }],
    }))
    render(<FlowEmptyShell />)
    fireEvent.click(await screen.findByRole('button', { name: 'First call guide' }))
    const panel = within(screen.getByRole('dialog', { name: 'Your first SIP call' }))
    expect(mocks.runScenarioTestSuite).not.toHaveBeenCalled()
    fireEvent.click(panel.getByRole('button', { name: 'Run local test' }))
    expect(await panel.findByText('Call and two-way audio verified')).toBeVisible()
    expect(mocks.runScenarioTestSuite).toHaveBeenCalledExactlyOnceWith(expect.any(String), [{
      scenarioId: starterAudio.id, expectations: starterCatalog[0].expectations, gate: '', localOnly: true,
    }])
    expect(panel.getByText(/45.*39/)).toBeVisible()
    expect(panel.getByRole('link', { name: 'View result #42' })).toBeVisible()
    expect(mocks.listRecentTestRuns).toHaveBeenCalledTimes(2)
  })

  it('keeps failed audio evidence exportable without claiming an unsaved history entry exists', async () => {
    mocks.currentScenarioId = ''
    mocks.listRecentTestRuns.mockResolvedValue([])
    mocks.listScenarios.mockResolvedValue([starterAudio])
    mocks.listBuiltInChecks.mockResolvedValue(starterCatalog)
    const result = Result.createFrom({
      passed: false, execution: 'completed', callChecks: [
        { rule: 'CALL TX INVITE -> RX INVITE=200 -> TX ACK', passed: true },
        { rule: 'LINK caller -> receiver BY TOKEN TO 200 AUDIO', passed: false },
      ],
    })
    mocks.runScenarioTestSuite.mockImplementation(async (suiteId) => ({
      suiteId, stopped: false, results: [{
        scenarioId: starterAudio.id, state: 'failed', outcome: { logRunId: 'audio-log', historyError: 'no space', result },
      }],
    }))
    mocks.saveScenarioTestReport.mockResolvedValue('/report.html')
    render(<FlowEmptyShell />)
    fireEvent.click(await screen.findByRole('button', { name: 'First call guide' }))
    const panel = within(screen.getByRole('dialog'))
    fireEvent.click(panel.getByRole('button', { name: 'Run local test' }))
    expect(await panel.findByText(/Check audio playback/)).toBeVisible()
    expect(panel.getByRole('alert')).toHaveTextContent(/not saved/)
    expect(panel.queryByRole('link', { name: /View result/ })).not.toBeInTheDocument()
    fireEvent.click(panel.getByRole('button', { name: 'Save HTML report' }))
    expect(await panel.findByText('HTML report saved.')).toBeVisible()
    expect(mocks.saveScenarioTestReport).toHaveBeenCalledWith(starterAudio.name, 'audio-log', result)
  })

  it('does not treat an edited starter rejection or a stopped retry as a passed call', async () => {
    mocks.currentScenarioId = ''
    mocks.listRecentTestRuns.mockResolvedValue([])
    mocks.listScenarios.mockResolvedValue([starterAudio])
    mocks.listBuiltInChecks.mockResolvedValue(starterCatalog)
    mocks.runScenarioTestSuite
      .mockImplementationOnce(async (suiteId) => ({
        suiteId, stopped: false, results: [{ scenarioId: starterAudio.id, state: 'error', error: 'local-only scenarios' }],
      }))
      .mockImplementationOnce(async (suiteId) => ({
        suiteId, stopped: true, results: [{ scenarioId: starterAudio.id, state: 'stopped' }],
      }))
    render(<FlowEmptyShell />)
    fireEvent.click(await screen.findByRole('button', { name: 'First call guide' }))
    const panel = within(screen.getByRole('dialog'))
    fireEvent.click(panel.getByRole('button', { name: 'Run local test' }))
    expect(await panel.findByRole('alert')).toHaveTextContent(/loopback/i)
    fireEvent.click(panel.getByRole('button', { name: 'Try again' }))
    expect(await panel.findByText('Local test stopped')).toBeVisible()
    expect(panel.queryByText('Call and two-way audio verified')).not.toBeInTheDocument()
    expect(panel.queryByRole('link', { name: /View result/ })).not.toBeInTheDocument()
  })

  it('never substitutes another saved scenario when the local audio example was deleted', async () => {
    mocks.currentScenarioId = ''
    mocks.listRecentTestRuns.mockResolvedValue([])
    mocks.listScenarios.mockResolvedValue([starterPrack, { id: 'user-pbx', name: starterAudio.name }])
    mocks.listBuiltInChecks.mockResolvedValue(starterCatalog)
    render(<FlowEmptyShell />)
    expect(await screen.findByRole('button', { name: starterAudio.name })).toBeVisible()
    expect(await screen.findByRole('button', { name: 'Starter checks' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'First call guide' })).not.toBeInTheDocument()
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
    const suites = dialog.getByRole('combobox', { name: 'Saved suites' })
    await chooseOption(suites, 'My SIP checks')
    expect(dialog.getByRole('textbox', { name: 'Expected SIP responses: Starter PRACK' })).toHaveValue('INVITE=486')
    expect(mocks.runScenarioTestSuite).not.toHaveBeenCalled()
    await chooseOption(suites, 'Local SIP checks')
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))
    await waitFor(() => expect(mocks.runScenarioTestSuite).toHaveBeenCalledWith(expect.any(String), [
      { scenarioId: 'builtin-check-prack', expectations: ['PRACK RX INVITE=180 ON caller', 'PRACK TX INVITE=180 ON receiver'], gate: '', localOnly: true },
    ]))
  })

  it('resolves cancellation checks from the saved flow but respects a manually entered suite verdict', async () => {
    mocks.loadScenario.mockImplementation(async (id: string) => ({
      id, name: id, flow_data: JSON.stringify({ nodes: [
        { id: 'dial', type: 'command', data: { command: 'MakeCall' } },
        { id: 'cancel', type: 'command', data: { command: 'Cancel' } },
      ], edges: [] }),
    }))
    mocks.runScenarioTestSuite.mockImplementation(async (suiteId) => ({ suiteId, stopped: false, results: [] }))
    render(<ScenarioTree />)
    const dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 1' }))
    fireEvent.change(dialog.getByRole('textbox', { name: 'Expected SIP responses: Scenario 1' }), { target: { value: 'INVITE=486' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))
    await waitFor(() => expect(mocks.runScenarioTestSuite).toHaveBeenCalledWith(expect.any(String), [
      { scenarioId: 'scenario-2', expectations: ['CANCEL=200', 'INVITE=487'], gate: '' },
      { scenarioId: 'scenario-1', expectations: ['INVITE=486'], gate: '' },
    ]))
  })

  it('runs a suite with the stored flow digest of each scenario and the REGISTER profile applied to it', async () => {
    const digests: Record<string, string> = { 'scenario-1': '1'.repeat(64), 'scenario-2': '2'.repeat(64) }
    mocks.loadScenario.mockImplementation(async (id: string) => ({
      id, name: id, flow_data: JSON.stringify({ nodes: [], edges: [] }), flow_sha256: digests[id],
    }))
    mocks.listRegisterProfiles.mockResolvedValue([
      { id: 'office', revision: 'office-r1', name: 'Office', interval: 0, hasDefault: true, defaultAuthId: '', dnCount: 0 },
      { id: 'uat', revision: 'uat-r4', name: 'UAT', interval: 0, hasDefault: false, defaultAuthId: '', dnCount: 2 },
    ])
    setDefaultRegisterProfile('office')
    pinRegisterProfile('scenario-2', 'uat')
    mocks.runScenarioTestSuite.mockImplementation(async (suiteId) => ({ suiteId, stopped: false, results: [] }))
    render(<ScenarioTree />)
    const dialog = await openTestSuite()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 2' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Scenario 1' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Run suite' }))

    await waitFor(() => expect(mocks.runScenarioTestSuite).toHaveBeenCalledWith(expect.any(String), [
      {
        scenarioId: 'scenario-2', expectations: ['INVITE=200'], gate: '',
        registerApproval: { workspaceId: 'default', flowSha256: '2'.repeat(64), profileId: 'uat', revision: 'uat-r4' },
      },
      {
        scenarioId: 'scenario-1', expectations: ['INVITE=200'], gate: '',
        registerApproval: { workspaceId: 'default', flowSha256: '1'.repeat(64), profileId: 'office', revision: 'office-r1' },
      },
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
    await chooseOption(dialog.getByRole('combobox', { name: 'Saved suites' }), 'Before release')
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
    await chooseOption(dialog.getByRole('combobox', { name: 'Saved suites' }), 'Two scenarios')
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
    fireEvent.click(dialog.getByRole('tab', { name: 'Settings' }))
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
    await chooseOption(dialog.getByRole('combobox', { name: 'Saved suites' }), suiteName)
    fireEvent.click(dialog.getByRole('button', { name: 'Compare runs' }))
    const selected = dialog.getByRole('combobox', { name: 'Selected run' })
    const baseline = dialog.getByRole('combobox', { name: 'Baseline run' })
    expect(baseline).toHaveTextContent(/^#2 /)
    await chooseOption(selected, /^#2 /)
    expect(baseline).toHaveTextContent(/^#1 /)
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
    await chooseOption(selected, /^#1 /)
    expect(baseline).toHaveTextContent('Choose a baseline run')
    expect(dialog.getByRole('button', { name: 'Save HTML report' })).toBeDisabled()
    expect(baseline).toBeEnabled()
    await chooseOption(baseline, /^#2 /)
    expect(baseline).toHaveTextContent(/^#2 /)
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
    expect(dialog.getByRole('combobox', { name: 'Saved suites' })).toBeDisabled()
    expect(dialog.getByRole('button', { name: 'Run suite' })).toBeDisabled()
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

  it('lets the dialog close while stopping and keeps the suite result visible after reopening', async () => {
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
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Test suite' })).not.toBeInTheDocument()

    await act(async () => suite.resolve({ suiteId, stopped: true, results: [
      { scenarioId: 'scenario-1', state: 'stopped', outcome: { historyError: '', result: new Result({ execution: 'stopped' }) } },
      { scenarioId: 'scenario-2', state: 'not-run' },
    ] }))
    const reopened = await openTestSuite()
    fireEvent.click(reopened.getByRole('tab', { name: 'Run log' }))
    const [first, second] = suiteResultRows()
    expect(first.getByText('Stopped')).toBeVisible()
    expect(second.getByText('Not run')).toBeVisible()
    expect(reopened.getByText('Suite stopped')).toBeVisible()
  })

  it('creates an empty scenario and saves the current one first', async () => {
    mocks.isDirty = true
    mocks.createScenario.mockResolvedValue({ id: 'scenario-3', name: 'Scenario 3' })

    render(<ScenarioTree />, { wrapper: OverlayProvider })

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getByRole('button', { name: 'New Scenario' }))
    const modal = within(await screen.findByRole('dialog', { name: 'Create Scenario' }))
    expect(modal.queryByRole('combobox')).toBeNull()
    expect(modal.getByRole('button', { name: 'Create' })).toBeDisabled()
    fireEvent.change(modal.getByLabelText('Scenario name'), { target: { value: ' Scenario 3 ' } })
    fireEvent.click(modal.getByRole('button', { name: 'Create' }))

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

  it('creates a blank scenario after closing an incomplete template without clearing the name', async () => {
    mocks.createScenario.mockResolvedValue({ id: 'blank', name: 'Blank' })
    render(<ScenarioTree />, { wrapper: OverlayProvider })
    fireEvent.click(screen.getByRole('button', { name: 'New Scenario' }))
    const modal = within(await screen.findByRole('dialog', { name: 'Create Scenario' }))
    fireEvent.change(modal.getByLabelText('Scenario name'), { target: { value: 'Blank' } })
    const templates = modal.getByRole('button', { name: 'Use template' })
    fireEvent.click(templates)
    await chooseOption(modal.getByLabelText('Scenario type'), 'IVR handoff')
    expect(modal.getByLabelText('PBX host')).toBeInvalid()
    fireEvent.click(templates)
    expect(modal.queryByLabelText('Scenario type')).toBeNull()
    expect(modal.queryByLabelText('PBX host')).toBeNull()
    fireEvent.click(modal.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(mocks.createScenario).toHaveBeenCalledWith('Blank'))
    expect(mocks.createScenarioFromTemplate).not.toHaveBeenCalled()
  })

  it('creates an incoming handset listener without carrying over PBX or inactive WSS settings', async () => {
    mocks.createScenarioFromTemplate.mockResolvedValue('incoming')
    render(<ScenarioTree />, { wrapper: OverlayProvider })
    fireEvent.click(screen.getByRole('button', { name: 'New Scenario' }))
    const modal = within(await screen.findByRole('dialog', { name: 'Create Scenario' }))
    const change = (label: string, value: string) => fireEvent.change(modal.getByLabelText(label), { target: { value } })
    change('Scenario name', 'Receive a call')
    fireEvent.click(modal.getByRole('button', { name: 'Use template' }))
    const template = modal.getByLabelText('Scenario type')
    await chooseOption(template, 'IVR handoff')
    change('PBX host', 'lab.example.test')
    fireEvent.click(modal.getByRole('switch', { name: 'Use REGISTER profile' }))
    await chooseOption(template, 'Answer registered handset')
    expect(modal.queryByRole('switch', { name: 'Use REGISTER profile' })).not.toBeInTheDocument()
    expect(modal.getByText('ws://127.0.0.1:8080/sip')).toBeVisible()
    expect(modal.getByText(/30 seconds/)).toBeVisible()
    expect(modal.queryByLabelText('PBX host')).toBeNull()
    await chooseOption(modal.getByLabelText('Transport'), 'WSS')
    expect(modal.getByText('wss://127.0.0.1:8443/sip')).toBeVisible()
    change('Listener certificate path (required)', '/cert.pem')
    change('Listener private key path (required)', '/key.pem')
    change('Local port', '9080')
    await chooseOption(modal.getByLabelText('Transport'), 'WS')
    expect(modal.queryByLabelText(/private key/)).toBeNull()
    change('WebSocket path', '/sip?token=secret')
    expect(modal.getByLabelText('WebSocket path')).toBeInvalid()
    change('WebSocket path', '/test/sip')
    expect(modal.getByText('ws://127.0.0.1:9080/test/sip')).toBeVisible()
    change('Handset number', 'sip:202@test')
    fireEvent.click(modal.getByRole('button', { name: 'Create' }))
    expect(modal.getByLabelText('Handset number')).toBeInvalid()
    expect(mocks.createScenarioFromTemplate).not.toHaveBeenCalled()
    change('Handset number', '0202')
    change('My number', '0101')
    fireEvent.click(modal.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(mocks.createScenarioFromTemplate).toHaveBeenCalledWith({
      kind: 'ws-incoming', name: 'Receive a call', extension: '0101', wsPeerDn: '0202', wsWebRTC: false,
      transport: 'WS', localPort: 9080, wsPath: '/test/sip',
    }))
  })

  it('creates a Korean outgoing browser handset scenario with only the WSS listener key pair', async () => {
    mocks.locale = 'ko'
    mocks.createScenarioFromTemplate.mockResolvedValue('outgoing')
    render(<ScenarioTree />, { wrapper: OverlayProvider })
    fireEvent.click(screen.getByRole('button', { name: '새 시나리오' }))
    const modal = within(await screen.findByRole('dialog', { name: '시나리오 생성' }))
    const change = (label: string, value: string) => fireEvent.change(modal.getByLabelText(label), { target: { value } })
    expect(modal.queryByLabelText('시나리오 유형')).toBeNull()
    fireEvent.click(modal.getByRole('button', { name: '템플릿 사용' }))
    const template = modal.getByLabelText('시나리오 유형')
    await chooseOption(template, '단말 등록 후 전화 받기')
    expect(modal.getByText(/등록한 단말에서 내 번호로 전화하세요/)).toBeVisible()
    await chooseOption(template, '단말 등록 후 전화 걸기')
    change('시나리오 이름', '브라우저 발신')
    await chooseOption(modal.getByLabelText('전송 방식'), 'WSS')
    expect(modal.getByText(/30초/)).toBeVisible()
    expect(modal.getByText('wss://127.0.0.1:8443/sip')).toBeVisible()
    expect(modal.queryByLabelText(/CA 인증서|SDES/)).toBeNull()
    change('수신용 인증서 경로 (필수)', ' /cert.pem ')
    expect(modal.getByLabelText('수신용 개인 키 경로 (필수)')).toBeInvalid()
    change('수신용 개인 키 경로 (필수)', '-----BEGIN PRIVATE KEY-----')
    expect(modal.getByLabelText('수신용 개인 키 경로 (필수)')).toBeInvalid()
    change('수신용 개인 키 경로 (필수)', ' /key.pem ')
    fireEvent.click(modal.getByRole('checkbox', { name: /브라우저 SDP/ }))
    fireEvent.click(modal.getByRole('button', { name: '생성' }))
    await waitFor(() => expect(mocks.createScenarioFromTemplate).toHaveBeenCalledWith({
      kind: 'ws-outgoing', name: '브라우저 발신', extension: '100', wsPeerDn: '200', wsWebRTC: true,
      transport: 'WSS', localPort: 8443, wsPath: '/sip', tlsCertFile: '/cert.pem', tlsKeyFile: '/key.pem',
    }))
  })

  it('creates a WSS load template with a remote path, PEM references and secure media', async () => {
    mocks.createScenarioFromTemplate.mockResolvedValue('wss-load')
    render(<ScenarioTree />, { wrapper: OverlayProvider })
    fireEvent.click(screen.getByRole('button', { name: 'New Scenario' }))
    const modal = within(await screen.findByRole('dialog', { name: 'Create Scenario' }))
    const change = (label: string, value: string) => fireEvent.change(modal.getByLabelText(label), { target: { value } })
    fireEvent.click(modal.getByRole('button', { name: 'Use template' }))
    await chooseOption(modal.getByLabelText('Scenario type'), 'Trunk load')
    change('Call duration (seconds)', '15')
    fireEvent.click(modal.getByRole('switch', { name: 'Measure inbound RTP' }))
    const audio = modal.getByRole('button', { name: /Loop audio during calls/ })
    fireEvent.click(audio)
    await chooseOption(modal.getByRole('combobox', { name: /Audio source/i }), /Korean greeting/i)
    fireEvent.click(audio)
    const transport = modal.getByLabelText('Transport')
    await chooseOption(transport, 'WS')
    expect(modal.getByLabelText('PBX port')).toHaveValue(80)
    await chooseOption(transport, 'WSS')
    expect(modal.getByLabelText('PBX port')).toHaveValue(443)
    change('PBX port', '8089')
    await chooseOption(transport, 'WS')
    expect(modal.getByLabelText('PBX port')).toHaveValue(8089)
    await chooseOption(transport, 'WSS')
    change('WebSocket path', '/ws?token=secret')
    expect(modal.getByLabelText('WebSocket path')).toBeInvalid()
    change('WebSocket path', '/gateway/ws')
    change('Scenario name', 'Lab WSS')
    change('PBX host', 'pbx.example.test')
    change('Caller number', '100')
    change('Target number', '200')
    change('Listener certificate path (required)', '/cert.pem')
    change('Listener private key path (required)', '/key.pem')
    fireEvent.click(modal.getByLabelText('Require SRTP (SDES)'))
    fireEvent.click(modal.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(mocks.createScenarioFromTemplate).toHaveBeenCalledWith(expect.objectContaining({
      transport: 'wss', pbxPort: 8089, wsPath: '/gateway/ws', tlsCertFile: '/cert.pem', tlsKeyFile: '/key.pem', srtp: true,
      callDurationSeconds: 15, measureRtp: true, builtinAudio: 'hello-ko',
    })))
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
    fireEvent.click(modal.getByRole('button', { name: 'Use template' }))
    await chooseOption(modal.getByLabelText('Scenario type'), 'IVR handoff')
    await chooseOption(modal.getByLabelText('Transport'), 'TCP')
    await chooseOption(modal.getByLabelText('DTMF mode'), 'SIP INFO')
    const fields = {
      'Scenario name': ' Lab IVR ',
      'PBX host': 'lab-pbx.example.test',
      'PBX port': '5070',
      'IVR target number': '300',
      'Caller number': '200',
      'Extension': '340',
      'DTMF digit': '4',
    }
    for (const [label, value] of Object.entries(fields)) {
      fireEvent.change(modal.getByLabelText(label), { target: { value } })
    }
    expect(modal.getByRole('switch', { name: 'Use REGISTER profile' })).not.toBeChecked()
    fireEvent.click(modal.getByRole('switch', { name: 'Use REGISTER profile' }))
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
        registerAuth: true,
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
    fireEvent.click(modal.getByRole('button', { name: 'Use template' }))
    await chooseOption(modal.getByLabelText('Scenario type'), template)
    await chooseOption(modal.getByLabelText('Transport'), 'TCP')

    expect(modal.getByLabelText('Primary extension')).toBeInvalid()
    expect(modal.getByLabelText('Backup extension')).toBeInvalid()
    expect(modal.getByRole('switch', { name: 'Primary uses REGISTER profile' })).not.toBeChecked()
    expect(modal.getByRole('switch', { name: 'Use REGISTER profile' })).not.toBeChecked()
    fireEvent.click(modal.getByRole('switch', { name: 'Primary uses REGISTER profile' }))
    fireEvent.click(modal.getByRole('switch', { name: 'Use REGISTER profile' }))
    const fields = {
      'Scenario name': ' Lab failover ',
      'PBX host': 'lab-pbx.example.test',
      'PBX port': '5070',
      'Target number': '300',
      'Caller number': '200',
      'Primary extension': '310',
      'Backup extension': '340',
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
      primaryRegisterAuth: true,
      registerAuth: true,
      ...(ringSeconds === undefined ? {} : { ringSeconds }),
    }))
  })

  it('opens the filtered list row without starting a call or fetching previews', async () => {
    render(<ScenarioTree library />)
    await screen.findByRole('button', { name: 'Scenario 1' })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Scenario 2' } })
    expect(screen.queryByRole('button', { name: 'Scenario 1' })).not.toBeInTheDocument()
    const row = screen.getByRole('button', { name: 'Scenario 2' })
    expect(within(row).getByLabelText(/^Updated Apr /)).toHaveAttribute('datetime', '2026-04-09T10:00:00Z')
    expect(mocks.loadScenario).not.toHaveBeenCalled()
    fireEvent.click(row)
    const preview = await screen.findByRole('complementary', { name: 'Scenario preview' })
    expect(await within(preview).findByText('Add a starting endpoint to this flow.')).toBeVisible()
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(mocks.startScenario).not.toHaveBeenCalled()
    fireEvent.doubleClick(row)

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/flow/$id',
      params: { id: 'scenario-2' },
      search: { name: 'Scenario 2' },
    }))
  })

  it('keeps selection and keyboard navigation on the filtered rows and ignores late preview data', async () => {
    mocks.currentScenarioId = ''
    const old = Promise.withResolvers<{id: string; flow_data: string}>()
    mocks.loadScenario.mockImplementation((id: string) => id === 'scenario-1' ? old.promise : Promise.resolve({
      id, flow_data: JSON.stringify({nodes: [{id:'phone',type:'phone',data:{dn:'4000'}},{id:'call',type:'command',data:{command:'MakeCall',number:'5000'}}],edges:[{source:'phone',target:'call'}]}),
    }))
    render(<ScenarioTree library />)
    const first = await screen.findByRole('button', {name:'Scenario 1'})
    const second = screen.getByRole('button', {name:'Scenario 2'})
    expect(screen.queryByText(/↑ ↓ Move/)).toBeNull()
    expect(first).toHaveAttribute('aria-keyshortcuts', expect.stringContaining('Space'))
    first.focus()
    fireEvent.keyDown(first, {key:' '})
    expect(first).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(first, {key:'ArrowDown'})
    expect(second).toHaveFocus()
    await screen.findByText('5000')
    await act(async () => old.resolve({id:'scenario-1',flow_data:'{}'}))
    expect(screen.getByText('5000')).toBeVisible()
    fireEvent.keyDown(second, {key:' '})
    expect(screen.queryByRole('complementary')).toBeNull()
    fireEvent.keyDown(second, {key:'ArrowUp'})
    fireEvent.keyDown(first, {key:'Escape'})
    expect(first).toHaveFocus()
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(mocks.saveScenario).not.toHaveBeenCalled()
    expect(mocks.startScenario).not.toHaveBeenCalled()
  })

  it('opens run bindings without saving or sending an unbound receiver template', async () => {
    mocks.currentScenarioId = ''
    mocks.loadScenario.mockResolvedValue({
      id: 'scenario-2', name: 'Scenario 2',
      flow_data: JSON.stringify({
        nodes: [
          { id: 'agents', type: 'phonePool', data: { template: true, poolRole: 'uas', label: 'Agents' } },
          { id: 'wait', type: 'event', data: { event: 'Incoming' } },
          { id: 'reject', type: 'command', data: { command: 'Reject' } },
        ],
        edges: [{source: 'agents', target: 'wait'}, {source: 'wait', target: 'reject'}],
      }),
    })
    render(<ScenarioTree />)
    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getAllByTitle('Run scenario')[1])
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({to:'/flow/soak',search:{scenarioId:'scenario-2'}}))
    expect(mocks.startScenario).not.toHaveBeenCalled()
    expect(mocks.saveScenario).not.toHaveBeenCalled()
  })

  it('opens SIP test setup from preview without sending traffic', async () => {
    mocks.currentScenarioId = ''
    render(<ScenarioTree library />)
    fireEvent.click(await screen.findByRole('button', { name: 'Scenario 2' }))
    const panel = screen.getByRole('complementary', { name:'Scenario preview' })
    fireEvent.click(within(panel).getByRole('button', { name:'SIP tests' }))
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({to:'/flow/$id',params:{id:'scenario-2'},search:{name:'Scenario 2',testWorkspace:true}}))
    expect(mocks.startScenario).not.toHaveBeenCalled()
  })

  it('filters the list by name without hiding other saved scenarios from a suite', async () => {
    render(<ScenarioTree library />)

    const search = screen.getByRole('searchbox', { name: 'Search scenarios' })
    await screen.findByRole('button', { name: 'Scenario 1' })
    fireEvent.change(search, { target: { value: 'not here' } })
    expect(screen.getByText('No matching scenarios.')).toBeVisible()
    fireEvent.change(search, { target: { value: '  sCENARIO 2  ' } })
    expect(screen.queryByRole('button', { name: 'Scenario 1' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Scenario 2' })).toBeVisible()

    const dialog = await openTestSuite()
    expect(dialog.getByRole('checkbox', { name: 'Scenario 1' })).toBeVisible()
    expect(dialog.getByRole('checkbox', { name: 'Scenario 2' })).toBeVisible()
  })

  it('filters favorites by ID across tab changes without confusing duplicate names or running a scenario', async () => {
    mocks.currentScenarioId = ''
    mocks.listRecentTestRuns.mockResolvedValue([])
    mocks.listBuiltInChecks.mockResolvedValue(starterCatalog)
    mocks.listScenarios.mockResolvedValue([starterAudio, { id: 'lab', name: starterAudio.name }])
    const { rerender } = render(<FlowEmptyShell />)
    await screen.findByRole('button', { name: 'Starter checks' })
    fireEvent.click(screen.getByRole('button', { name: 'My scenarios' }))
    const star = screen.getByRole('button', { name: 'Favorite: Starter Call Audio' })
    fireEvent.click(star)
    fireEvent.click(screen.getByRole('button', { name: 'Examples' }))
    expect(screen.getByRole('button', { name: 'Favorite: Starter Call Audio' })).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'Favorites' }))
    const search = screen.getByRole('searchbox', { name: 'Search scenarios' })
    fireEvent.change(search, { target: { value: 'audio' } })
    rerender(<FlowEmptyShell view="results" />)
    rerender(<FlowEmptyShell />)
    expect(screen.getByRole('searchbox')).toHaveValue('audio')
    const selected = screen.getByRole('button', { name: 'Favorite: Starter Call Audio' })
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(selected)
    expect(screen.queryByRole('button', { name: 'Starter Call Audio' })).not.toBeInTheDocument()
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(mocks.startScenario).not.toHaveBeenCalled()
  })

  it('links only the newest recent test for each scenario and never counts a stop as failure', async () => {
    mocks.currentScenarioId = ''
    mocks.listRecentTestRuns.mockResolvedValue([
      { id: 7, scenarioId: 'scenario-2', scenarioName: 'Scenario 2', finishedAt: 700, execution: 'stopped', passed: false },
      { id: 5, scenarioId: 'scenario-2', scenarioName: 'Scenario 2', finishedAt: 500, execution: 'completed', passed: false },
    ])
    render(<FlowEmptyShell />)
    const card = (await screen.findByRole('button', { name: 'Scenario 2' })).closest('li')!
    expect(await within(card).findByRole('link', { name: /#7/ })).toHaveTextContent(/Stopped/i)
    expect(within(card).queryByRole('link', { name: /#5/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('listitem').filter((item) => item.querySelector('a'))).toHaveLength(1)
  })

  it('uses Korean copy for primary scenario actions when Korean locale is selected', async () => {
    mocks.locale = 'ko'

    render(<ScenarioTree />)

    const createButton = await screen.findByRole('button', { name: '새 시나리오' })
    const sortButton = screen.getByRole('button', { name: '시나리오 정렬' })

    expect(createButton).toHaveAttribute('title', '새 시나리오')
    expect(sortButton).toHaveAttribute('title', '시나리오 정렬 (수정일 (최신순))')
    expect((await screen.findAllByTitle('저장 상태: 저장됨')).length).toBeGreaterThan(0)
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

  it('distinguishes the open scenario from a running one and prevents starting a second run', async () => {
    mocks.executionStatus = 'running'
    mocks.activeExecutionScenarioId = 'scenario-2'

    render(<ScenarioTree />)

    const current = await screen.findByRole('button', { name: 'Scenario 1', current: true })
    const running = screen.getByRole('button', { name: 'Scenario 2', current: false })
    expect(current).toHaveAccessibleDescription('saved')
    expect(running).toHaveAccessibleDescription(/Running.*saved/)
    expect(within(current).getByText('saved')).not.toBeVisible()
    expect(within(running).getByText('Running')).toBeVisible()
    expect(within(current).queryByText('Running')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run scenario: Scenario 1' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Stop scenario: Scenario 2' })).toBeEnabled()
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
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions: Scenario 1' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    await waitFor(() => {
      expect(mocks.showConfirmModal).toHaveBeenCalled()
    })
    expect(mocks.deleteScenario).not.toHaveBeenCalled()
  })

  it('deletes when user confirms the delete confirmation', async () => {
    mocks.showConfirmModal.mockResolvedValue(true)

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions: Scenario 1' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    await waitFor(() => {
      expect(mocks.deleteScenario).toHaveBeenCalledWith('scenario-1')
      expect(mocks.clearScenarioSession).toHaveBeenCalledWith('scenario-1')
    })
  })

  it('forgets the REGISTER profile pinned to a scenario once it is deleted, leaving other pins and the default', async () => {
    setDefaultRegisterProfile('office')
    pinRegisterProfile('scenario-1', 'uat')
    pinRegisterProfile('scenario-2', 'uat')
    mocks.showConfirmModal.mockResolvedValue(true)
    mocks.deleteScenario.mockResolvedValue(undefined)

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions: Scenario 1' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    await waitFor(() => expect(getRegisterOverlay()).toEqual({ defaultProfileId: 'office', pins: { 'scenario-2': 'uat' } }))
  })

  it('keeps the pinned REGISTER profile when the scenario could not be deleted', async () => {
    pinRegisterProfile('scenario-1', 'uat')
    mocks.showConfirmModal.mockResolvedValue(true)
    mocks.deleteScenario.mockRejectedValue(new Error('database is locked'))

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions: Scenario 1' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('database is locked')))
    expect(getRegisterOverlay()).toEqual({ pins: { 'scenario-1': 'uat' } })
  })

  it('shares the saved-scenario cache and keeps the last list visible while it refreshes', async () => {
    const { default: client } = await import('@/lib/query-client')
    let resolveRefresh: (value: any[]) => void = () => {}
    mocks.listScenarios
      .mockResolvedValueOnce([
        { id: 'scenario-1', name: 'Scenario 1', created_at: '', updated_at: '' },
        { id: 'scenario-2', name: 'Scenario 2', created_at: '', updated_at: '' },
      ])
      .mockReturnValueOnce(new Promise((resolve) => { resolveRefresh = resolve }))
    const app = render(<ScenarioTree />)
    await screen.findByText('Scenario 1')
    expect(mocks.listScenarios).toHaveBeenCalledTimes(1)
    void client.invalidateQueries({ queryKey: ['scenarios'] })
    await waitFor(() => expect(mocks.listScenarios).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Scenario 1')).toBeVisible()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    resolveRefresh([{ id: 'scenario-1', name: 'Scenario 1', created_at: '', updated_at: '' }])
    await waitFor(() => expect(screen.queryByText('Scenario 2')).not.toBeInTheDocument())
    app.unmount()
  })

  it('refreshes the dashboard rows and totals after scenario rename and delete', async () => {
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
    const { rerender } = render(<FlowEmptyShell view="results" />)
    const table = await screen.findByRole('table', { name: 'Recent SIP tests' })
    expect(within(table).getByRole('link', { name: 'Lab PBX' })).toBeVisible()
    rerender(<FlowEmptyShell />)
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'More actions: Lab PBX' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    await screen.findByRole('button', { name: 'Lab PBX renamed' })
    rerender(<FlowEmptyShell view="results" />)
    expect(await screen.findByRole('link', { name: 'Lab PBX renamed' })).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Lab PBX' })).not.toBeInTheDocument()

    rerender(<FlowEmptyShell />)
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'More actions: Lab PBX renamed' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await waitFor(() => expect(mocks.deleteScenario).toHaveBeenCalledWith('lab'))
    rerender(<FlowEmptyShell view="results" />)
    expect(await screen.findByText('No saved tests yet.')).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Lab PBX renamed' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Failed runs\s*0/ })).toBeDisabled()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('saves the current scenario before switching to another one', async () => {
    mocks.isDirty = true

    render(<ScenarioTree />)

    const scenario = await screen.findByRole('button', { name: 'Scenario 2' })
    scenario.focus()
    expect(scenario).toHaveFocus()
    fireEvent.click(scenario)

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

    fireEvent.click(await screen.findByRole('button', { name: 'Run scenario: Scenario 2' }))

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

    fireEvent.click(await screen.findByRole('button', { name: 'Stop scenario: Scenario 2' }))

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
    expect(screen.getByTitle('Save status: unsaved changes')).toBeVisible()
    expect(screen.getByTitle('Save status: saving')).toBeVisible()
  })
})
