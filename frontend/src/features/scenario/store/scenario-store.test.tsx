import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const routeState = vi.hoisted(() => ({
  scenarioId: 'scenario-1' as string | null,
}))

vi.mock('../hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({
    scenarioId: routeState.scenarioId,
    scenarioName: routeState.scenarioId,
    isFlowRoot: routeState.scenarioId === null,
    isFlowScenarioRoute: routeState.scenarioId !== null,
  }),
}))

import {
  useScenarioIsDirty,
  useScenarioSaveStatus,
  useScenarioStore,
} from './scenario-store'

describe('scenario-store', () => {
  beforeEach(() => {
    routeState.scenarioId = 'scenario-1'

    useScenarioStore.setState((state) => ({
      dirtyByScenarioId: {},
      saveStatusByScenarioId: {},
      actions: state.actions,
    }))
  })

  it('defaults to a saved clean state for the current route scenario', () => {
    const { result } = renderHook(() => ({
      isDirty: useScenarioIsDirty(),
      saveStatus: useScenarioSaveStatus(),
    }))

    expect(result.current.isDirty).toBe(false)
    expect(result.current.saveStatus).toBe('saved')
  })

  it('tracks dirty and save status independently for each scenario id', () => {
    const { result, rerender } = renderHook(() => ({
      isDirty: useScenarioIsDirty(),
      saveStatus: useScenarioSaveStatus(),
    }))

    act(() => {
      const { actions } = useScenarioStore.getState()
      actions.setDirty('scenario-1', true)
      actions.setSaveStatus('scenario-2', 'saving')
    })

    expect(result.current.isDirty).toBe(true)
    expect(result.current.saveStatus).toBe('modified')

    routeState.scenarioId = 'scenario-2'
    rerender()

    expect(result.current.isDirty).toBe(false)
    expect(result.current.saveStatus).toBe('saving')
  })

  it('resets and clears per-scenario session state', () => {
    const { result, rerender } = renderHook(() => ({
      isDirty: useScenarioIsDirty(),
      saveStatus: useScenarioSaveStatus(),
    }))

    act(() => {
      useScenarioStore.getState().actions.setDirty('scenario-1', true)
    })

    expect(result.current.isDirty).toBe(true)
    expect(result.current.saveStatus).toBe('modified')

    act(() => {
      useScenarioStore.getState().actions.resetScenarioSession('scenario-1')
    })

    expect(result.current.isDirty).toBe(false)
    expect(result.current.saveStatus).toBe('saved')

    act(() => {
      useScenarioStore.getState().actions.setSaveStatus('scenario-1', 'saving')
      useScenarioStore.getState().actions.clearScenarioSession('scenario-1')
    })

    rerender()

    expect(result.current.isDirty).toBe(false)
    expect(result.current.saveStatus).toBe('saved')
  })
})
