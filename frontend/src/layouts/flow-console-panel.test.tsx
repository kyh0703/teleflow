import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FlowConsolePanel } from './flow-console-panel'

const mocks = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'ko',
  consoleTab: 'log' as 'log' | 'timeline',
  setBottomTab: vi.fn(),
  setConsolePanelSize: vi.fn(),
}))

vi.mock('@/features/execution/components/execution-log', () => ({
  ExecutionLog: () => <div>Execution Log</div>,
}))

vi.mock('@/features/execution/components/execution-timeline', () => ({
  ExecutionTimeline: () => <div>Execution Timeline</div>,
}))

vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children, id }: { children: React.ReactNode; id?: string }) => (
    <div data-testid={id ? `panel-${id}` : undefined}>{children}</div>
  ),
  ResizableHandle: () => <div data-testid="resize-handle" />,
}))

vi.mock('./store/workspace-panel-store', () => ({
  useWorkspaceConsolePanelSize: () => 33,
  useWorkspaceConsoleTab: () => mocks.consoleTab,
  useWorkspacePanelActions: () => ({
    setBottomTab: mocks.setBottomTab,
    setConsolePanelSize: mocks.setConsolePanelSize,
  }),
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

describe('FlowConsolePanel', () => {
  beforeEach(() => {
    mocks.locale = 'en'
    mocks.consoleTab = 'log'
    mocks.setBottomTab.mockReset()
    mocks.setConsolePanelSize.mockReset()
  })

  it('renders English console tabs by default', () => {
    render(<FlowConsolePanel>Workspace</FlowConsolePanel>)

    expect(screen.getByRole('button', { name: 'Log' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Timeline' })).toBeInTheDocument()
    expect(screen.getByText('Execution Log')).toBeInTheDocument()
  })

  it('uses Korean console tab labels when Korean locale is selected', () => {
    mocks.locale = 'ko'

    render(<FlowConsolePanel>Workspace</FlowConsolePanel>)

    fireEvent.click(screen.getByRole('button', { name: '타임라인' }))

    expect(screen.getByRole('button', { name: '로그' })).toBeInTheDocument()
    expect(mocks.setBottomTab).toHaveBeenCalledWith('timeline')
  })
})
