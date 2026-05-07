import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsLayout } from './settings-layout'

const mocks = vi.hoisted(() => ({
  isConsoleOpen: false,
  consolePanelSize: 33,
  setConsolePanelSize: vi.fn(),
  setBottomTab: vi.fn(),
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('@tanstack/react-router', () => ({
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
  useWorkspaceConsoleTab: () => 'log',
  useWorkspacePanelActions: () => ({
    setConsolePanelSize: mocks.setConsolePanelSize,
    setBottomTab: mocks.setBottomTab,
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

vi.mock('./app-sidebar', () => ({
  AppSidebar: () => <aside>Sidebar</aside>,
}))

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    messages: {
      settingsLayout: {
        title: mocks.locale === 'en' ? 'Settings' : '설정',
        tabs: {
          general: 'General',
          sip: 'SIP',
        },
        titles: {
          general: 'General',
          sip: mocks.locale === 'en' ? 'SIP Settings' : 'SIP 설정',
        },
        emptySelection:
          mocks.locale === 'en'
            ? 'Select a settings category on the left.'
            : '왼쪽에서 설정 카테고리를 선택해 주세요.',
      },
      flowConsole: {
        tabs: {
          log: mocks.locale === 'en' ? 'Log' : '로그',
          timeline: mocks.locale === 'en' ? 'Timeline' : '타임라인',
        },
      },
    },
  }),
}))

describe('SettingsLayout', () => {
  beforeEach(() => {
    mocks.isConsoleOpen = false
    mocks.consolePanelSize = 33
    mocks.locale = 'en'
    mocks.setConsolePanelSize.mockReset()
    mocks.setBottomTab.mockReset()
  })

  it('renders settings content without the console when closed', () => {
    const { getByText, getAllByText, queryByText } = render(
      <SettingsLayout activeTab="general">
        <div>Settings Content</div>
      </SettingsLayout>
    )

    expect(getByText('Settings Content')).toBeTruthy()
    expect(getAllByText('General').length).toBeGreaterThan(0)
    expect(queryByText('Execution Log')).toBeNull()
  })

  it('renders the shared console panel when open', () => {
    mocks.isConsoleOpen = true

    const { getByText } = render(
      <SettingsLayout activeTab="general">
        <div>Settings Content</div>
      </SettingsLayout>
    )

    expect(getByText('Settings Content')).toBeTruthy()
    expect(getByText('Execution Log')).toBeTruthy()
    expect(getByText('Log')).toBeTruthy()
    expect(getByText('Timeline')).toBeTruthy()
  })

  it('renders the localized SIP title for the active tab', () => {
    mocks.locale = 'ko'

    const { getByRole } = render(
      <SettingsLayout activeTab="sip">
        <div>Settings Content</div>
      </SettingsLayout>
    )

    expect(getByRole('heading', { name: 'SIP 설정' })).toBeTruthy()
  })
})
