import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppSidebar as Navigation } from './app-sidebar'

function AppSidebar() {
  return <Navigation />
}

const mocks = vi.hoisted(() => ({
  pathname: '/flow/scenario-1',
  toggleConsole: vi.fn(),
  toggleLeftPanel: vi.fn(),
  navigate: vi.fn(),
  toastError: vi.fn(),
  isDirty: false,
  saveNow: vi.fn<(...args: any[]) => Promise<void>>(),
  leftPanel: 'scenario' as 'scenario' | 'closed',
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: mocks.pathname }),
  useNavigate: () => mocks.navigate,
}))

vi.mock('@/features/settings/store/settings-modal-store', () => ({
  openSettings: () => { throw new Error('router failed') },
  useSettingsModal: () => ({ open: false, section: 'general' }),
}))

vi.mock('./store/workspace-panel-store', () => ({
  useWorkspaceConsoleOpen: () => false,
  useNavigationCollapsed: () => false,
  useWorkspaceLeftPanel: () => mocks.leftPanel,
  useWorkspaceLastOpenedScenarioId: () => 'scenario-1',
  useWorkspaceLastOpenedScenarioName: () => 'Scenario 1',
  useWorkspacePanelActions: () => ({
    toggleConsole: mocks.toggleConsole,
    toggleLeftPanel: mocks.toggleLeftPanel,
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
    mocks.navigate.mockReset()
    mocks.toastError.mockReset()
  })

  it('saves the current scenario before opening settings in the modal', async () => {
    mocks.isDirty = true

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Settings'))

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
      expect(mocks.toastError).toHaveBeenCalledWith('Failed to navigate: Error: router failed')
    })
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it.each(['Settings', 'PBX settings', 'REGISTER profiles', 'Dashboard', 'Softphone', 'Run logs', 'Performance testing', 'PCAP analysis', 'Scenarios'])('blocks navigation to %s when saving the current scenario fails', async (item) => {
    mocks.isDirty = true
    mocks.saveNow.mockRejectedValue(new Error('save failed'))

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText(item))

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
    })
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('opens the unified log workspace without toggling a side panel', async () => {
    render(<AppSidebar />)
    fireEvent.click(screen.getByRole('button', { name: 'Run logs' }))
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/flow', search: { view: 'logs' } }))
  })

  it('saves the current scenario before opening the dashboard from the logo', async () => {
    mocks.isDirty = true

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('TeleFlow Home'))

    await waitFor(() => {
      expect(mocks.saveNow).toHaveBeenCalledTimes(1)
      expect(mocks.navigate).toHaveBeenCalledWith({ to: '/flow/dashboard' })
    })
  })

  it('shows a toast when route navigation throws', async () => {
    mocks.navigate.mockRejectedValue(new Error('router failed'))

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Dashboard'))

    await waitFor(() => {
      expect(mocks.navigate).toHaveBeenCalledWith({ to: '/flow/dashboard' })
      expect(mocks.toastError).toHaveBeenCalledWith('Failed to navigate: Error: router failed')
    })
  })

  it('toggles the active flow nav item closed when clicked again', async () => {
    mocks.pathname = '/flow/scenario-1'

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Scenario list'))

    await waitFor(() => {
      expect(mocks.toggleLeftPanel).toHaveBeenCalledWith('scenario')
    })
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('re-enters the last scenario from /flow root instead of toggling closed', async () => {
    mocks.pathname = '/flow'

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Resume editing: Scenario 1'))

    await waitFor(() => {
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/flow/$id',
        params: { id: 'scenario-1' },
        search: { name: 'Scenario 1' },
      })
    })
    expect(mocks.toggleLeftPanel).not.toHaveBeenCalled()
  })
})
