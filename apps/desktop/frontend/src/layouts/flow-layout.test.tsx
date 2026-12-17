import { fireEvent, render } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FlowLayout } from './flow-layout'

const mocks = vi.hoisted(() => ({
  isDirty: false,
  isConsoleOpen: false,
  consolePanelSize: 33,
  setConsolePanelSize: vi.fn(),
  setConsoleOpen: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: '/flow' }),
  useNavigate: () => vi.fn(),
}))

vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({ scenarioId: 'test', scenarioName: null, isFlowScenarioRoute: true }),
}))

vi.mock('@/features/scenario/builder/store/flow-editor-context', () => ({
  FlowEditorProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

vi.mock('@/features/scenario/store/scenario-store', () => ({
  useScenarioIsDirty: () => mocks.isDirty,
  useScenarioSaveStatus: () => mocks.isDirty ? 'modified' : 'saved',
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
    setConsoleOpen: mocks.setConsoleOpen,
  }),
}))

vi.mock('@/features/execution/components/execution-log', () => ({
  ExecutionLog: () => <div>Execution Log</div>,
}))

vi.mock('@/features/execution/components/execution-timeline', () => ({
  ExecutionTimeline: () => <div>Execution Timeline</div>,
}))

vi.mock('@/lib/i18n/provider', async () => {
  const actual = await vi.importActual<typeof import('@/lib/i18n/messages')>('@/lib/i18n/messages')

  return {
    useI18n: () => ({
      locale: 'en',
      setLocale: vi.fn(),
      messages: actual.getTranslations('en'),
    }),
  }
})

vi.mock('./app-sidebar', () => ({
  AppSidebar: () => <aside>Sidebar</aside>,
}))

describe('FlowLayout beforeunload guard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  beforeEach(() => {
    mocks.isDirty = false
    mocks.isConsoleOpen = false
    mocks.consolePanelSize = 33
    mocks.setConsolePanelSize.mockReset()
  })

  it('prevents browser unload when there are unsaved changes', () => {
    mocks.isDirty = true
    render(<FlowLayout><div>Content</div></FlowLayout>)

    const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent
    Object.defineProperty(event, 'returnValue', {
      writable: true,
      value: undefined,
    })

    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(event.returnValue).toBe('')
  })

  it('renders the execution footer from the layout when the console is open', () => {
    mocks.isConsoleOpen = true

    const { getByText } = render(<FlowLayout><div>Content</div></FlowLayout>)

    expect(getByText('Content')).toBeTruthy()
    expect(getByText('Execution Log')).toBeTruthy()
    expect(getByText('Execution logs')).toBeTruthy()
    expect(getByText('SIP ladder')).toBeTruthy()
  })

  it('keeps workspace input when opening and closing the execution console', () => {
    function Workspace() {
      const [value, setValue] = useState('')
      return <input aria-label="Draft" value={value} onChange={(event) => setValue(event.target.value)} />
    }

    const view = () => <FlowLayout><Workspace /></FlowLayout>
    const { getByRole, getByText, queryByText, rerender } = render(view())
    fireEvent.change(getByRole('textbox', { name: 'Draft' }), { target: { value: 'INVITE=486' } })
    mocks.isConsoleOpen = true
    rerender(view())
    expect(getByText('Execution Log')).toBeVisible()
    expect(getByRole('textbox', { name: 'Draft' })).toHaveValue('INVITE=486')
    mocks.isConsoleOpen = false
    rerender(view())
    expect(queryByText('Execution Log')).not.toBeInTheDocument()
    expect(getByRole('textbox', { name: 'Draft' })).toHaveValue('INVITE=486')
  })
})
