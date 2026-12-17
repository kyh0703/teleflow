import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsLayout } from './settings-layout'

const mocks = vi.hoisted(() => ({
  isConsoleOpen: false,
  consolePanelSize: 33,
  setConsolePanelSize: vi.fn(),
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: '/settings/general' }),
  useNavigate: () => vi.fn(),
  Link: ({ children, to, className }: any) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))

vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ResizableHandle: () => <div />,
}))

vi.mock('./store/workspace-panel-store', () => ({
  useWorkspaceConsoleOpen: () => mocks.isConsoleOpen,
  useWorkspaceConsolePanelSize: () => mocks.consolePanelSize,
  useWorkspaceSipFlow: () => null,
  useWorkspacePanelActions: () => ({
    setConsolePanelSize: mocks.setConsolePanelSize,
    toggleConsole: vi.fn(),
  }),
}))

vi.mock('@/features/scenario/store/scenario-store', () => ({
  useScenarioIsDirty: () => false,
}))

vi.mock('@/features/execution/components/execution-log', () => ({
  ExecutionLog: () => <div>Execution Log</div>,
}))

vi.mock('@/features/execution/components/execution-timeline', () => ({
  ExecutionTimeline: () => <div>Execution Timeline</div>,
}))

vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({ scenarioId: null, scenarioName: null }),
}))

vi.mock('./app-sidebar', () => ({
  AppSidebar: () => <aside>Sidebar</aside>,
}))

vi.mock('@/lib/i18n/provider', async () => {
  const { getTranslations } = await vi.importActual<typeof import('@/lib/i18n/messages')>('@/lib/i18n/messages')
  return { useI18n: () => ({ locale: mocks.locale, messages: getTranslations(mocks.locale) }) }
})

describe('SettingsLayout', () => {
  beforeEach(() => {
    mocks.isConsoleOpen = false
    mocks.consolePanelSize = 33
    mocks.locale = 'en'
    mocks.setConsolePanelSize.mockReset()
  })

  it('renders settings content without the console when closed', () => {
    const { getByText, queryByText } = render(
      <SettingsLayout>
        <div>Settings Content</div>
      </SettingsLayout>
    )

    expect(getByText('Settings Content')).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Settings' })).not.toBeInTheDocument()
    expect(queryByText('Execution Log')).toBeNull()
  })

  it('does not show the editor console on settings pages', () => {
    mocks.isConsoleOpen = true
    render(<SettingsLayout><div>Settings Content</div></SettingsLayout>)
    expect(screen.queryByText('Execution Log')).not.toBeInTheDocument()
  })

  it('shows the PBX screen without an extra SIP tab or banner', () => {
    mocks.locale = 'ko'
    render(<SettingsLayout><h1>PBX 설정</h1></SettingsLayout>)
    expect(screen.getByRole('heading', { name: 'PBX 설정' })).toBeVisible()
    expect(screen.queryByRole('banner')).toBeNull()
    expect(screen.queryByText('SIP 설정')).toBeNull()
  })
})
