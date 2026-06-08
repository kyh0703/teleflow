import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppSidebar } from './app-sidebar'

const mocks = vi.hoisted(() => ({
  pathname: '/flow/scenario-1',
  toggleConsole: vi.fn(),
  toggleLeftPanel: vi.fn(),
  setLeftPanel: vi.fn(),
  navigate: vi.fn(),
  toastError: vi.fn(),
  isDirty: false,
  saveNow: vi.fn<(...args: any[]) => Promise<void>>(),
  leftPanel: 'scenario' as 'scenario' | 'palette' | 'closed',
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: mocks.pathname }),
  useNavigate: () => mocks.navigate,
}))

vi.mock('./store/workspace-panel-store', () => ({
  useWorkspaceConsoleOpen: () => false,
  useWorkspaceLeftPanel: () => mocks.leftPanel,
  useWorkspaceLastOpenedScenarioId: () => 'scenario-1',
  useWorkspaceLastOpenedScenarioName: () => 'Scenario 1',
  useWorkspacePanelActions: () => ({
    toggleConsole: mocks.toggleConsole,
    toggleLeftPanel: mocks.toggleLeftPanel,
    setLeftPanel: mocks.setLeftPanel,
  }),
}))

vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({
    scenarioId: mocks.pathname.startsWith('/flow/') ? 'scenario-1' : null,
    scenarioName: 'Scenario 1',
    isFlowRoot: mocks.pathname === '/flow',
    isFlowScenarioRoute: mocks.pathname.startsWith('/flow/'),
  }),
}))

vi.mock('@/features/scenario/store/scenario-store', () => ({
  useScenarioIsDirty: () => mocks.isDirty,
}))

vi.mock('@/features/scenario/builder/store/flow-editor-context', () => ({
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
  usePbxInstances: () => [],
}))

vi.mock('sonner', () => ({
  toast: {
    error: mocks.toastError,
  },
}))

vi.mock('../../bindings/teleflow/internal/adapters/wails/binding/updatebinding', () => ({
  GetAppVersion: vi.fn().mockResolvedValue(''),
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

describe('AppSidebar flow persistence guard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  beforeEach(() => {
    mocks.pathname = '/flow/scenario-1'
    mocks.isDirty = false
    mocks.saveNow.mockReset()
    mocks.saveNow.mockResolvedValue(undefined)
    mocks.leftPanel = 'scenario'
    mocks.locale = 'en'
    mocks.toggleConsole.mockReset()
    mocks.toggleLeftPanel.mockReset()
    mocks.setLeftPanel.mockReset()
    mocks.navigate.mockReset()
    mocks.toastError.mockReset()
  })

  it('saves the current scenario before navigating away from the flow route', async () => {
    mocks.isDirty = true

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Settings'))

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
      expect(mocks.navigate).toHaveBeenCalledWith({ to: '/settings/general' })
    })
  })

  it('blocks route navigation when saving the current scenario fails', async () => {
    mocks.isDirty = true
    mocks.saveNow.mockRejectedValue(new Error('save failed'))

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Settings'))

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
    })
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('saves the current scenario before navigating to the flow root from the logo', async () => {
    mocks.isDirty = true

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('TeleFlow Home'))

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
      expect(mocks.navigate).toHaveBeenCalledWith({ to: '/flow' })
    })
  })

  it('shows a toast when route navigation throws', async () => {
    mocks.navigate.mockRejectedValue(new Error('router failed'))

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Settings'))

    await waitFor(() => {
      expect(mocks.navigate).toHaveBeenCalledWith({ to: '/settings/general' })
      expect(mocks.toastError).toHaveBeenCalledWith('Failed to navigate: Error: router failed')
    })
  })

  it('toggles the active flow nav item closed when clicked again', async () => {
    mocks.pathname = '/flow/scenario-1'

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Tree'))

    await waitFor(() => {
      expect(mocks.toggleLeftPanel).toHaveBeenCalledWith('scenario')
    })
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('re-enters the last scenario from /flow root instead of toggling closed', async () => {
    mocks.pathname = '/flow'

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Tree'))

    await waitFor(() => {
      expect(mocks.setLeftPanel).toHaveBeenCalledWith('scenario')
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/flow/$id',
        params: { id: 'scenario-1' },
        search: { name: 'Scenario 1' },
      })
    })
    expect(mocks.toggleLeftPanel).not.toHaveBeenCalled()
  })
})
