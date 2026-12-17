import { fireEvent, render, screen } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { getTranslations } from '@/lib/i18n/messages'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FLOW_WORKSPACE_SIDEBAR_MAX_WIDTH,
  FLOW_WORKSPACE_SIDEBAR_MIN_WIDTH,
  FLOW_WORKSPACE_SIDEBAR_WIDTH,
} from '@/layouts/flow-workspace-layout'
import { ScenarioBuilder } from './scenario-builder'

const mocks = vi.hoisted(() => ({
  selectedNodeId: null as string | null,
  nodes: [] as Node[],
  running: null as string | null,
  updateNodeData: vi.fn(),
  setSelectedNode: vi.fn(),
  onNodesChange: vi.fn(),
  leftPanel: 'scenario' as 'scenario' | 'closed',
}))

vi.mock('@xyflow/react', () => ({
  ReactFlowProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({
    children,
    id,
    defaultSize,
    minSize,
    maxSize,
  }: {
    children: React.ReactNode
    id?: string
    defaultSize?: number | string
    minSize?: number | string
    maxSize?: number | string
  }) => (
    <div
      data-testid={id ? `panel-${id}` : undefined}
      data-default-size={defaultSize != null ? String(defaultSize) : undefined}
      data-min-size={minSize != null ? String(minSize) : undefined}
      data-max-size={maxSize != null ? String(maxSize) : undefined}
    >
      {children}
    </div>
  ),
  ResizableHandle: () => <div data-testid="resize-handle" />,
}))

vi.mock('./canvas', () => ({
  Canvas: () => <div>Canvas</div>,
}))

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: 'en', messages: getTranslations('en') }),
}))

vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionActiveScenarioId: () => mocks.running,
  useExecutionStatus: () => mocks.running ? 'running' : 'idle',
}))

vi.mock('@/features/scenario/components/scenario-tree', () => ({
  ScenarioTree: () => <div>Scenario Tree</div>,
}))

vi.mock('../lib/backend-contract', () => ({
  validateBackendContract: vi.fn().mockResolvedValue([]),
}))

vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({
    scenarioId: 'scenario-1',
    scenarioName: 'Scenario 1',
    isFlowRoot: false,
    isFlowScenarioRoute: true,
  }),
}))

vi.mock('@/features/scenario/store/scenario-store', () => ({
  useScenarioSaveStatus: () => 'saved',
}))

vi.mock('@/layouts/store/workspace-panel-store', () => ({
  useWorkspaceLeftPanel: () => mocks.leftPanel,
}))

vi.mock('../store/flow-editor-context', () => ({
  useFlowEditorActions: () => mocks,
  useFlowEditorLoadedScenarioId: () => 'scenario-1',
  useFlowEditorValidationErrors: () => [],
  useFlowEditorEdges: () => [],
  useFlowEditorNodes: () => mocks.nodes,
  useFlowEditorSelectedNodeId: () => mocks.selectedNodeId,
}))

describe('ScenarioBuilder properties panel', () => {
  beforeEach(() => {
    mocks.selectedNodeId = null
    mocks.nodes = []
    mocks.leftPanel = 'scenario'
    mocks.running = null
    vi.clearAllMocks()
  })

  it('hides the properties panel when no node is selected', () => {
    render(<ScenarioBuilder />)
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(screen.queryAllByTestId('resize-handle')).toHaveLength(1)
  })

  it('keeps the resizable phone inspector available alongside the canvas', () => {
    mocks.selectedNodeId = 'node-1'
    mocks.nodes = [{
      id: 'node-1', type: 'sipInstance', position: { x: 0, y: 0 },
      data: { label: '4300', register: true },
    }]
    render(<ScenarioBuilder />)
    expect(screen.getByLabelText('DN')).toHaveValue('4300')
    expect(screen.getAllByTestId('resize-handle')).toHaveLength(2)
  })

  it('hides the inspector only for a run of the loaded scenario', () => {
    mocks.selectedNodeId = 'answer'
    mocks.nodes = [{
      id: 'answer', type: 'command', position: { x: 0, y: 0 },
      data: { label: 'Answer', command: 'Answer', answerTrigger: 'notify-talk' },
    }]
    mocks.running = 'scenario-2'
    const { rerender } = render(<ScenarioBuilder />)
    expect(screen.getByLabelText('Answer when')).toHaveTextContent(/NOTIFY Event: talk/)

    mocks.running = 'scenario-1'
    rerender(<ScenarioBuilder />)
    expect(screen.queryByLabelText('Answer when')).toBeNull()
    expect(screen.queryByTestId('panel-properties')).toBeNull()
    expect(screen.queryAllByTestId('resize-handle')).toHaveLength(1)

    mocks.running = null
    rerender(<ScenarioBuilder />)
    expect(screen.getByLabelText('Answer when')).toHaveTextContent(/NOTIFY Event: talk/)
  })

  it('edits only the selected event, and closes both the panel and its selection', () => {
    mocks.selectedNodeId = 'first'
    mocks.nodes = [
      { id: 'first', type: 'event', position: { x: 0, y: 0 }, data: { event: 'Incoming', number: '4300' } },
      { id: 'second', type: 'event', position: { x: 240, y: 0 }, data: { event: 'Timeout', timeout: 5000 }, selected: true },
    ]
    const { rerender } = render(<ScenarioBuilder />)
    expect(screen.getByLabelText('Incoming caller number')).toHaveValue('4300')
    mocks.selectedNodeId = 'second'
    rerender(<ScenarioBuilder />)
    expect(screen.queryByLabelText('Incoming caller number')).toBeNull()
    fireEvent.change(screen.getByLabelText('Timeout delay'), { target: { value: '250' } })
    expect(mocks.updateNodeData).toHaveBeenCalledExactlyOnceWith('second', { timeout: 250 })
    fireEvent.click(screen.getByRole('button', { name: 'Close properties' }))
    expect(mocks.setSelectedNode).toHaveBeenCalledWith(null)
    expect(mocks.onNodesChange).toHaveBeenCalledWith([{ id: 'second', type: 'select', selected: false }])
  })

  it('gives the canvas both sidebars back when a selected node is removed and the workspace panel closes', () => {
    mocks.leftPanel = 'closed'
    mocks.selectedNodeId = 'removed'
    render(<ScenarioBuilder />)

    expect(screen.queryByText('Scenario Tree')).not.toBeInTheDocument()
    expect(screen.getByText('Canvas')).toBeInTheDocument()
    expect(screen.queryByTestId('panel-sidebar')).toBeNull()
    expect(screen.queryByTestId('panel-properties')).toBeNull()
    expect(screen.queryAllByTestId('resize-handle')).toHaveLength(0)
  })

  it('uses the shared flow sidebar width bounds when the workspace panel is open', () => {
    const { getByTestId } = render(<ScenarioBuilder />)

    expect(getByTestId('panel-sidebar')).toHaveAttribute('data-default-size', FLOW_WORKSPACE_SIDEBAR_WIDTH)
    expect(getByTestId('panel-sidebar')).toHaveAttribute('data-min-size', FLOW_WORKSPACE_SIDEBAR_MIN_WIDTH)
    expect(getByTestId('panel-sidebar')).toHaveAttribute('data-max-size', FLOW_WORKSPACE_SIDEBAR_MAX_WIDTH)
  })
})
