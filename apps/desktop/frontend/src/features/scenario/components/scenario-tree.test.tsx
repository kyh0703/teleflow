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
  syncEngineRunningState: vi.fn(),
  showExecutionTimeline: vi.fn(),
  setLastOpenedScenario: vi.fn(),
  setLeftPanel: vi.fn(),
  navigate: vi.fn(),
  showConfirmModal: vi.fn<(...args: any[]) => Promise<boolean>>(),
  toastError: vi.fn(),
  pbxInstances: [] as Array<{
    id: string;
    name: string;
    host: string;
    port: string;
    transport: 'UDP' | 'TCP';
    registerInterval: string;
  }>,
  listScenarios: vi.fn<(...args: any[]) => Promise<any[]>>(),
  createScenario: vi.fn(),
  loadScenario: vi.fn(),
  saveScenario: vi.fn(),
  renameScenario: vi.fn(),
  deleteScenario: vi.fn(),
  startScenario: vi.fn(),
  stopScenario: vi.fn(),
  showTextInputModal: vi.fn<(...args: any[]) => Promise<string | null>>(),
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
}))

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
    mocks.createScenario.mockReset()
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
    mocks.showTextInputModal.mockReset()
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
        description: 'Enter a scenario name.',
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

  it('snapshots the only configured PBX before running a non-current scenario row', async () => {
    mocks.currentScenarioId = 'scenario-1'
    mocks.isDirty = false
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
      pbxHost: '127.0.0.1',
      pbxPort: '5060',
      pbxTransport: 'UDP',
      registerIntervalSeconds: 300,
    })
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
