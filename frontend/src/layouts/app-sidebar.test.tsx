import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppSidebar } from './app-sidebar'

const mocks = vi.hoisted(() => ({
  pathname: '/flow/scenario-1',
  toggleConsole: vi.fn(),
  toggleLeftPanel: vi.fn(),
  setLeftPanel: vi.fn(),
  navigate: vi.fn(),
  leftPanel: 'scenario' as 'scenario' | 'palette' | 'closed',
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
  useScenarioIsDirty: () => false,
}))

vi.mock('@/components/modal/confirm-modal', () => ({
  showConfirmModal: vi.fn(),
}))

vi.mock('../../bindings/teleflow/internal/binding/updatebinding', () => ({
  GetAppVersion: vi.fn().mockResolvedValue('0.1.0'),
}))

afterEach(() => {
  cleanup()
})

describe('AppSidebar', () => {
  beforeEach(() => {
    mocks.pathname = '/flow/scenario-1'
    mocks.leftPanel = 'scenario'
    mocks.toggleConsole.mockReset()
    mocks.toggleLeftPanel.mockReset()
    mocks.setLeftPanel.mockReset()
    mocks.navigate.mockReset()
  })

  it('keeps the sidebar status bar below the footer controls on flow routes', () => {
    const { container } = render(<AppSidebar />)

    const aside = container.querySelector('aside')
    const footerGroup = aside?.lastElementChild as HTMLElement
    const footerControls = footerGroup.firstElementChild as HTMLElement
    const consoleButton = screen.getByLabelText('Console')
    const settingsLink = screen.getByLabelText('Settings')
    const statusBar = screen.getByLabelText('Application status')

    expect(footerControls.firstElementChild).toBe(consoleButton)
    expect(footerControls.lastElementChild).toBe(settingsLink)
    expect(footerGroup.lastElementChild).toBe(statusBar)
  })

  it('keeps the console and settings buttons above the status bar on settings routes', () => {
    mocks.pathname = '/settings/general'

    const { container } = render(<AppSidebar />)

    const aside = container.querySelector('aside')
    const footerGroup = aside?.lastElementChild as HTMLElement
    const footerControls = footerGroup.firstElementChild as HTMLElement

    expect(screen.getByLabelText('Console')).toBeTruthy()
    expect(footerGroup.childElementCount).toBe(2)
    expect(footerControls.firstElementChild).toBe(screen.getByLabelText('Console'))
    expect(footerControls.lastElementChild).toBe(screen.getByLabelText('Settings'))
    expect(footerGroup.lastElementChild).toBe(screen.getByLabelText('Application status'))
  })

  it('renders the app version and copyright in the status bar', async () => {
    render(<AppSidebar />)

    const statusBar = screen.getByLabelText('Application status')

    expect(await screen.findByText('v0.1.0')).toBeTruthy()
    expect(statusBar).toHaveTextContent('© TeleFlow')
  })

  it('treats /flow root as an active workspace for the left panel buttons', () => {
    mocks.pathname = '/flow'
    mocks.leftPanel = 'palette'

    render(<AppSidebar />)

    expect(screen.getByLabelText('Components').className).toContain('bg-primary')
    expect(screen.getByLabelText('Tree').className).not.toContain('bg-primary')
  })
})
