import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ExecutionToolbar } from './execution-toolbar'

const mocks = vi.hoisted(() => ({
  status: 'idle',
  activeScenarioId: null as string | null,
  lastRunResult: null as {
    outcome: 'completed' | 'failed'
    failedNodeId?: string
    failureReason?: string
  } | null,
  currentScenarioId: 'scenario-1' as string | null,
  persistFlowSession: vi.fn<(...args: any[]) => Promise<boolean>>(),
  showExecutionTimeline: vi.fn(),
  resetExecution: vi.fn(),
  syncEngineRunningState: vi.fn(),
  startScenario: vi.fn<(scenarioId: string) => Promise<void>>(),
  stopScenario: vi.fn<() => Promise<void>>(),
}))

vi.mock('../store/execution-store', () => ({
  useExecutionStatus: () => mocks.status,
  useExecutionActiveScenarioId: () => mocks.activeScenarioId,
  useExecutionLastRunResult: () => mocks.lastRunResult,
  useExecutionActions: () => ({
    reset: mocks.resetExecution,
    syncEngineRunningState: mocks.syncEngineRunningState,
  }),
}))

vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({
    scenarioId: mocks.currentScenarioId,
    scenarioName: 'Scenario 1',
    isFlowRoot: false,
    isFlowScenarioRoute: true,
  }),
}))

vi.mock('@/features/scenario/hooks/use-persist-flow-session', () => ({
  usePersistFlowSession: () => mocks.persistFlowSession,
}))

vi.mock('@/layouts/store/workspace-panel-store', () => ({
  useWorkspacePanelActions: () => ({
    showExecutionTimeline: mocks.showExecutionTimeline,
  }),
}))

vi.mock('../hooks/use-engine-api', () => ({
  useEngineApi: () => ({
    startScenario: mocks.startScenario,
    stopScenario: mocks.stopScenario,
  }),
}))

vi.mock('../hooks/use-engine-running-sync', () => ({
  useEngineRunningSync: () => undefined,
}))

describe('ExecutionToolbar', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    mocks.status = 'idle'
    mocks.activeScenarioId = null
    mocks.lastRunResult = null
    mocks.currentScenarioId = 'scenario-1'
    mocks.persistFlowSession.mockReset()
    mocks.persistFlowSession.mockResolvedValue(true)
    mocks.showExecutionTimeline.mockReset()
    mocks.resetExecution.mockReset()
    mocks.syncEngineRunningState.mockReset()
    mocks.startScenario.mockReset()
    mocks.stopScenario.mockReset()
  })

  it('persists the current flow before starting the current scenario', async () => {
    render(<ExecutionToolbar />)

    fireEvent.click(screen.getByRole('button', { name: 'Run' }))

    await waitFor(() => {
      expect(mocks.persistFlowSession).toHaveBeenCalledTimes(1)
      expect(mocks.persistFlowSession).toHaveBeenCalledWith({ force: true, validate: true })
      expect(mocks.showExecutionTimeline).toHaveBeenCalledTimes(1)
      expect(mocks.resetExecution).toHaveBeenCalledWith({ clearInspection: false })
      expect(mocks.startScenario).toHaveBeenCalledWith('scenario-1')
    })
  })

  it('does not start execution when persisting the current flow fails', async () => {
    mocks.persistFlowSession.mockResolvedValue(false)

    render(<ExecutionToolbar />)

    fireEvent.click(screen.getByRole('button', { name: 'Run' }))

    await waitFor(() => {
      expect(mocks.persistFlowSession).toHaveBeenCalledTimes(1)
    })
    expect(mocks.showExecutionTimeline).not.toHaveBeenCalled()
    expect(mocks.resetExecution).not.toHaveBeenCalled()
    expect(mocks.startScenario).not.toHaveBeenCalled()
  })

  it('shows failed status when execution store reports a failed scenario', () => {
    mocks.status = 'failed'

    render(<ExecutionToolbar />)

    expect(screen.getByText('failed')).toBeInTheDocument()
  })

  it('shows the pinned failed run summary after the status returns to idle', () => {
    mocks.status = 'idle'
    mocks.lastRunResult = {
      outcome: 'failed',
      failedNodeId: 'cmd-1',
      failureReason: 'Invite failed',
    }

    render(<ExecutionToolbar />)

    expect(screen.getByText('idle')).toBeInTheDocument()
    expect(screen.getByText('Last failed at cmd-1: Invite failed')).toBeInTheDocument()
  })

  it('shows the pinned failed run summary while failed status is still visible', () => {
    mocks.status = 'failed'
    mocks.lastRunResult = {
      outcome: 'failed',
      failedNodeId: 'cmd-1',
      failureReason: 'Invite failed',
    }

    render(<ExecutionToolbar />)

    expect(screen.getByText('failed')).toBeInTheDocument()
    expect(screen.getByText('Last failed at cmd-1: Invite failed')).toBeInTheDocument()
  })

  it('clears the running state immediately after stop succeeds', async () => {
    mocks.status = 'running'
    mocks.activeScenarioId = 'scenario-1'

    render(<ExecutionToolbar />)

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))

    await waitFor(() => {
      expect(mocks.stopScenario).toHaveBeenCalledTimes(1)
      expect(mocks.syncEngineRunningState).toHaveBeenCalledWith(false, null, undefined, {
        recordLastResult: false,
        clearInspection: true,
      })
    })
    expect(mocks.showExecutionTimeline).not.toHaveBeenCalled()
  })
})
