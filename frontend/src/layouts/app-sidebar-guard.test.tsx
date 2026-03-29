import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppSidebar } from './app-sidebar'

const mocks = vi.hoisted(() => ({
  pathname: '/flow/scenario-1',
  toggleConsole: vi.fn(),
  toggleLeftPanel: vi.fn(),
  navigate: vi.fn(),
  isDirty: false,
  resetScenarioSession: vi.fn(),
  leftPanel: 'scenario' as 'scenario' | 'palette' | 'closed',
  showConfirmModal: vi.fn<(...args: any[]) => Promise<boolean>>(),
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
  useScenarioActions: () => ({
    resetScenarioSession: mocks.resetScenarioSession,
  }),
}))

vi.mock('@/components/modal/confirm-modal', () => ({
  showConfirmModal: mocks.showConfirmModal,
}))

describe('AppSidebar unsaved changes route guard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  beforeEach(() => {
    mocks.pathname = '/flow/scenario-1'
    mocks.isDirty = false
    mocks.resetScenarioSession.mockReset()
    mocks.leftPanel = 'scenario'
    mocks.toggleConsole.mockReset()
    mocks.toggleLeftPanel.mockReset()
    mocks.navigate.mockReset()
    mocks.showConfirmModal.mockReset()
  })

  it('does not navigate when user cancels the route change', async () => {
    mocks.isDirty = true
    mocks.showConfirmModal.mockResolvedValue(false)

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Settings'))

    await waitFor(() => {
      expect(mocks.showConfirmModal).toHaveBeenCalled()
    })
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('navigates when user confirms the route change', async () => {
    mocks.isDirty = true
    mocks.showConfirmModal.mockResolvedValue(true)

    render(<AppSidebar />)
    fireEvent.click(screen.getByLabelText('Settings'))

    await waitFor(() => {
      expect(mocks.resetScenarioSession).toHaveBeenCalledWith('scenario-1')
      expect(mocks.navigate).toHaveBeenCalledWith({ to: '/settings/general' })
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
})
