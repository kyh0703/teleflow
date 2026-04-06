import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExecutionLog } from './execution-log'
import { useExecutionStore } from '../store/execution-store'

describe('ExecutionLog', () => {
  beforeEach(() => {
    Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    })

    useExecutionStore.setState((state) => ({
      ...state,
      status: 'idle',
      activeScenarioId: null,
      nodeStates: {},
      actionLogs: [],
      sipMessages: [],
      edgeAnimations: [],
      scenarioError: null,
    }))
  })

  it('shows the readable instance label instead of the raw instance id when available', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      actionLogs: [
        {
          id: 'log-1',
          timestamp: 100,
          nodeId: 'evt-1',
          instanceId: 'inst-1',
          instanceLabel: '4300',
          message: 'Registered DN 4300',
          level: 'info',
          source: 'action',
        },
      ],
    }))

    render(<ExecutionLog />)

    expect(screen.getByText('[4300]')).toBeInTheDocument()
    expect(screen.queryByText('[inst-1]')).not.toBeInTheDocument()
  })
})
