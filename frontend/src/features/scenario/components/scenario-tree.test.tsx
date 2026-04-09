import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ScenarioTree } from './scenario-tree'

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
  syncEngineRunningState: vi.fn<(running: boolean, scenarioId: string | null) => void>(),
  showExecutionLog: vi.fn(),
  setLastOpenedScenario: vi.fn(),
  setLeftPanel: vi.fn(),
  navigate: vi.fn(),
  showConfirmModal: vi.fn<(...args: any[]) => Promise<boolean>>(),
  listScenarios: vi.fn<(...args: any[]) => Promise<any[]>>(),
  createScenario: vi.fn(),
  renameScenario: vi.fn(),
  deleteScenario: vi.fn(),
  startScenario: vi.fn(),
  stopScenario: vi.fn(),
  showTextInputModal: vi.fn<(...args: any[]) => Promise<string | null>>(),
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
}))

vi.mock('../hooks/use-scenario-api', () => ({
  useScenarioApi: () => ({
    listScenarios: mocks.listScenarios,
    createScenario: mocks.createScenario,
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
  useOptionalFlowEditorActions: () => ({
    saveNow: mocks.saveNow,
  }),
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
    showExecutionLog: mocks.showExecutionLog,
    setLastOpenedScenario: mocks.setLastOpenedScenario,
    setLeftPanel: mocks.setLeftPanel,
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

describe('ScenarioTree flow persistence', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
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
    mocks.showExecutionLog.mockReset()
    mocks.setLastOpenedScenario.mockReset()
    mocks.setLeftPanel.mockReset()
    mocks.navigate.mockReset()
    mocks.showConfirmModal.mockReset()
    mocks.listScenarios.mockReset()
    mocks.createScenario.mockReset()
    mocks.renameScenario.mockReset()
    mocks.deleteScenario.mockReset()
    mocks.startScenario.mockReset()
    mocks.stopScenario.mockReset()
    mocks.showTextInputModal.mockReset()

    mocks.listScenarios.mockResolvedValue([
      {
        id: 'scenario-1',
        name: 'Scenario 1',
        created_at: '2026-04-08T09:00:00.000Z',
        updated_at: '2026-04-09T09:00:00.000Z',
      },
      {
        id: 'scenario-2',
        name: 'Scenario 2',
        created_at: '2026-04-07T09:00:00.000Z',
        updated_at: '2026-04-08T09:00:00.000Z',
      },
    ])
  })

  it('creates a new scenario from the modal input and saves the current one first', async () => {
    mocks.isDirty = true
    mocks.showTextInputModal.mockResolvedValue('Scenario 3')
    mocks.createScenario.mockResolvedValue({ id: 'scenario-3', name: 'Scenario 3' })

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getByRole('button', { name: 'New Scenario' }))

    await waitFor(() => {
      expect(mocks.showTextInputModal).toHaveBeenCalledWith({
        title: 'Create Scenario',
        description: '새 시나리오 이름을 입력하세요.',
        placeholder: 'Scenario name',
        confirmLabel: 'Create',
      })
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
      expect(mocks.createScenario).toHaveBeenCalledWith('Scenario 3')
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/flow/$id',
        params: { id: 'scenario-3' },
        search: { name: 'Scenario 3' },
      })
    })
  })

  it('renders compact header action buttons for create and sort', async () => {
    render(<ScenarioTree />)

    const createButton = await screen.findByRole('button', { name: 'New Scenario' })
    const sortButton = screen.getByRole('button', { name: 'Sort scenarios' })

    expect(createButton.className).toContain('h-8')
    expect(createButton.className).toContain('w-8')
    expect(createButton.className).toContain('border-transparent')
    expect(createButton.className).toContain('hover:border-border')
    expect(createButton.className).not.toContain('w-full')
    expect(sortButton.className).toContain('h-8')
    expect(sortButton.className).toContain('w-8')
  })

  it('toggles the scenario list order between recent first and name', async () => {
    mocks.currentScenarioId = 'scenario-a'
    mocks.listScenarios.mockResolvedValue([
      {
        id: 'scenario-a',
        name: 'Zulu Scenario',
        created_at: '2026-04-08T09:00:00.000Z',
        updated_at: '2026-04-10T09:00:00.000Z',
      },
      {
        id: 'scenario-b',
        name: 'Alpha Scenario',
        created_at: '2026-04-07T09:00:00.000Z',
        updated_at: '2026-04-09T09:00:00.000Z',
      },
    ])

    render(<ScenarioTree />)

    await screen.findByText('Alpha Scenario')

    const sortButton = screen.getByRole('button', { name: 'Sort scenarios' })
    const getScenarioNames = () => screen.getAllByText(/Scenario$/).map((node) => node.textContent)

    expect(getScenarioNames()).toEqual(['Zulu Scenario', 'Alpha Scenario'])
    expect(sortButton).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(sortButton)

    expect(getScenarioNames()).toEqual(['Alpha Scenario', 'Zulu Scenario'])
    expect(sortButton).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(sortButton)

    expect(getScenarioNames()).toEqual(['Zulu Scenario', 'Alpha Scenario'])
    expect(sortButton).toHaveAttribute('aria-pressed', 'false')
  })

  it('does not create a new scenario when saving the current one fails', async () => {
    mocks.isDirty = true
    mocks.saveNow.mockRejectedValue(new Error('save failed'))
    mocks.showTextInputModal.mockResolvedValue('Scenario 3')

    render(<ScenarioTree />)

    await screen.findAllByText('Scenario 2')
    fireEvent.click(screen.getByRole('button', { name: 'New Scenario' }))

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
    })
    expect(mocks.createScenario).not.toHaveBeenCalled()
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
      expect(mocks.showExecutionLog).toHaveBeenCalledTimes(1)
      expect(mocks.resetExecution).toHaveBeenCalled()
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
    expect(mocks.showExecutionLog).not.toHaveBeenCalled()
    expect(mocks.resetExecution).not.toHaveBeenCalled()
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
      expect(mocks.syncEngineRunningState).toHaveBeenCalledWith(false, null)
    })
    expect(mocks.showExecutionLog).not.toHaveBeenCalled()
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
