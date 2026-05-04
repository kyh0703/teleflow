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
      lastRunResult: null,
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

  it('renders traced SIP responses with status line labels', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      actionLogs: [
        {
          id: 'log-2',
          timestamp: 101,
          nodeId: '',
          instanceId: 'inst-1',
          instanceLabel: '4604',
          message: 'SIP received 100 Trying',
          level: 'info',
          source: 'sip',
          sipMessage: {
            direction: 'received',
            messageType: 'response',
            responseCode: 100,
            reasonPhrase: 'Trying',
            callId: 'sip-call-1',
          },
        },
      ],
    }))

    render(<ExecutionLog />)

    expect(screen.getByText('SIP')).toBeInTheDocument()
    expect(screen.getByText('[4604]')).toBeInTheDocument()
    expect(screen.getByText('[Recv] 100 Trying <- call=sip-call-1')).toBeInTheDocument()
  })

  it('renders traced SIP requests with compact send formatting', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      actionLogs: [
        {
          id: 'log-3',
          timestamp: 102,
          nodeId: '',
          instanceId: 'inst-2',
          instanceLabel: '4603',
          message: 'SIP sent REGISTER',
          level: 'info',
          source: 'sip',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'REGISTER',
            callId: 'sip-call-2',
          },
        },
      ],
    }))

    render(<ExecutionLog />)

    expect(screen.getByText('[Send] REGISTER -> call=sip-call-2')).toBeInTheDocument()
    expect(screen.queryByText('[system]')).not.toBeInTheDocument()
    expect(screen.queryByText(/SIP sent REGISTER/)).not.toBeInTheDocument()
  })

  it('renders LIB and SIP badges with distinct colors', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      actionLogs: [
        {
          id: 'log-4',
          timestamp: 103,
          nodeId: 'system',
          instanceId: 'inst-lib',
          message: 'Network ready',
          level: 'info',
          source: 'library',
        },
        {
          id: 'log-5',
          timestamp: 104,
          nodeId: '',
          instanceId: 'inst-sip',
          instanceLabel: '4603',
          message: 'SIP sent REGISTER',
          level: 'info',
          source: 'sip',
          sipMessage: {
            direction: 'sent',
            messageType: 'request',
            method: 'REGISTER',
            callId: 'sip-call-3',
          },
        },
      ],
    }))

    render(<ExecutionLog />)

    expect(screen.getByText('LIB')).toHaveClass('bg-[#ededf2]', 'text-[#6e6e73]')
    expect(screen.getByText('SIP')).toHaveClass('bg-primary/[0.10]', 'text-[var(--accent-text)]')
  })

  it('pins the last failed run summary in the log header after returning to idle', () => {
    useExecutionStore.setState((state) => ({
      ...state,
      status: 'idle',
      lastRunResult: {
        outcome: 'failed',
        scenarioId: 'scenario-1',
        finishedAt: 200,
        failedNodeId: 'cmd-1',
        failureReason: 'Invite failed',
        nodeStates: {},
        instanceStates: {},
      },
    }))

    render(<ExecutionLog />)

    expect(screen.getByText('Last failed at cmd-1: Invite failed')).toBeInTheDocument()
  })
})
