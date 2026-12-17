import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppSidebar as Navigation } from './app-sidebar'
import { useSettingsModal } from '@/features/settings/store/settings-modal-store'

function AppSidebar() {
  return <Navigation />
}

const mocks = vi.hoisted(() => ({
  pathname: '/flow/scenario-1',
  toggleConsole: vi.fn(),
  toggleLeftPanel: vi.fn(),
  navigationCollapsed: null as boolean | null,
  setNavigationCollapsed: vi.fn(),
  navigate: vi.fn(),
  leftPanel: 'scenario' as 'scenario' | 'closed',
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: mocks.pathname }),
  useNavigate: () => mocks.navigate,
}))

vi.mock('./store/workspace-panel-store', () => ({
  useWorkspaceConsoleOpen: () => false,
  useNavigationCollapsed: () => mocks.navigationCollapsed,
  useWorkspaceLeftPanel: () => mocks.leftPanel,
  useWorkspaceLastOpenedScenarioId: () => 'scenario-1',
  useWorkspaceLastOpenedScenarioName: () => 'Scenario 1',
  useWorkspacePanelActions: () => ({
    toggleConsole: mocks.toggleConsole,
    toggleLeftPanel: mocks.toggleLeftPanel,
    setNavigationCollapsed: mocks.setNavigationCollapsed,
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
  useScenarioIsDirty: () => false,
}))

vi.mock('@/components/modal/confirm-modal', () => ({
  showConfirmModal: vi.fn(),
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

afterEach(() => {
  cleanup()
})

describe('AppSidebar', () => {
  beforeEach(() => {
    mocks.pathname = '/flow/scenario-1'
    mocks.leftPanel = 'scenario'
    mocks.locale = 'en'
    mocks.toggleConsole.mockReset()
    mocks.toggleLeftPanel.mockReset()
    mocks.navigationCollapsed = null
    mocks.setNavigationCollapsed.mockReset()
    mocks.navigate.mockReset()
  })

  it('shows compact captions and expands to the full navigation labels', () => {
    const { rerender } = render(<AppSidebar />)
    expect(screen.getByRole('button', { name: 'Performance testing' })).toHaveTextContent('Load')
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(mocks.setNavigationCollapsed).toHaveBeenCalledWith(false)
    mocks.navigationCollapsed = false
    rerender(<AppSidebar />)
    expect(screen.getByText('Settings')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(mocks.setNavigationCollapsed).toHaveBeenCalledWith(true)
  })

  it('distinguishes the scenario library from the active editor drawer', () => {
    render(<AppSidebar />)
    expect(screen.getByRole('button', { name: 'Scenario list' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Scenarios' })).toHaveAttribute('aria-current', 'page')
  })

  it.each(['/flow', '/flow/scenario-1'])(
    'keeps settings reachable without a separate theme menu on %s',
    (pathname) => {
      mocks.pathname = pathname
      render(<AppSidebar />)

      expect(screen.getByRole('button', { name: 'Settings' })).toBeVisible()
      expect(screen.queryByRole('button', { name: 'Default theme' })).not.toBeInTheDocument()
      expect(screen.queryByLabelText('Components')).not.toBeInTheDocument()
    },
  )

  it('opens PBX and general settings in the modal without navigating away', async () => {
    mocks.pathname = '/flow/scenario-1'
    render(<AppSidebar />)

    expect(screen.queryByRole('button', { name: 'SDP tools' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'PBX settings' }))
    await waitFor(() => expect(useSettingsModal.getState()).toMatchObject({ open: true, section: 'pbx' }))
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await waitFor(() => expect(useSettingsModal.getState()).toMatchObject({ open: true, section: 'general' }))
    expect(mocks.navigate).not.toHaveBeenCalled()
    useSettingsModal.setState({ open: false, section: 'general' })
  })

  it('uses Korean labels for icon-only navigation buttons when Korean locale is selected', () => {
    mocks.locale = 'ko'

    render(<AppSidebar />)

    expect(screen.getByLabelText('TeleFlow 홈')).toBeInTheDocument()
    expect(screen.getByLabelText('시나리오 목록')).toBeInTheDocument()
    expect(screen.queryByLabelText('기본 테마')).not.toBeInTheDocument()
    expect(screen.getByLabelText('콘솔')).toBeInTheDocument()
    expect(screen.getByLabelText('설정')).toBeInTheDocument()
  })
})
