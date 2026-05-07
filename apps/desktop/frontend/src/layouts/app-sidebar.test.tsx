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
    mocks.setLeftPanel.mockReset()
    mocks.navigate.mockReset()
  })

  it('keeps the footer controls at the bottom on flow routes', () => {
    const { container } = render(<AppSidebar />)

    const aside = container.querySelector('aside')
    const footerGroup = aside?.lastElementChild as HTMLElement
    const consoleButton = screen.getByLabelText('Console')
    const settingsLink = screen.getByLabelText('Settings')

    expect(footerGroup.firstElementChild).toBe(consoleButton)
    expect(footerGroup.lastElementChild).toBe(settingsLink)
    expect(screen.queryByLabelText('Application status')).toBeNull()
  })

  it('uses a light app chrome rail in light mode and reserves the black rail for dark mode', () => {
    const { container } = render(<AppSidebar />)

    const aside = container.querySelector('aside')

    expect(aside).toHaveClass('bg-[#f5f5f7]', 'text-[#1d1d1f]', 'dark:bg-black/80')
    expect(aside).not.toHaveClass('bg-black/80')
    expect(screen.getByLabelText('Console')).toHaveClass('text-[#6e6e73]', 'dark:text-white/58')
  })

  it('keeps only the console and settings buttons in the sidebar footer on settings routes', () => {
    mocks.pathname = '/settings/general'

    const { container } = render(<AppSidebar />)

    const aside = container.querySelector('aside')
    const footerGroup = aside?.lastElementChild as HTMLElement

    expect(screen.getByLabelText('Console')).toBeTruthy()
    expect(footerGroup.childElementCount).toBe(2)
    expect(footerGroup.firstElementChild).toBe(screen.getByLabelText('Console'))
    expect(footerGroup.lastElementChild).toBe(screen.getByLabelText('Settings'))
    expect(screen.queryByText('v0.1.0')).toBeNull()
  })

  it('treats /flow root as an active workspace for the left panel buttons', () => {
    mocks.pathname = '/flow'
    mocks.leftPanel = 'palette'

    render(<AppSidebar />)

    expect(screen.getByLabelText('Components').className).toContain('bg-primary')
    expect(screen.getByLabelText('Tree').className).not.toContain('bg-primary')
  })

  it('uses Korean labels for icon-only navigation buttons when Korean locale is selected', () => {
    mocks.locale = 'ko'

    render(<AppSidebar />)

    expect(screen.getByLabelText('TeleFlow 홈')).toBeInTheDocument()
    expect(screen.getByLabelText('시나리오 목록')).toBeInTheDocument()
    expect(screen.getByLabelText('컴포넌트')).toBeInTheDocument()
    expect(screen.getByLabelText('콘솔')).toBeInTheDocument()
    expect(screen.getByLabelText('설정')).toBeInTheDocument()
  })
})
