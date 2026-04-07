import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FLOW_WORKSPACE_SIDEBAR_MAX_WIDTH,
  FLOW_WORKSPACE_SIDEBAR_MIN_WIDTH,
  FLOW_WORKSPACE_SIDEBAR_WIDTH,
} from '@/layouts/flow-workspace-layout'
import { ScenarioBuilder } from './scenario-builder'

const mocks = vi.hoisted(() => ({
  selectedNodeId: null as string | null,
  nodes: [] as any[],
  saveNow: vi.fn(),
  leftPanel: 'scenario' as 'scenario' | 'palette' | 'closed',
  startListening: vi.fn(),
  stopListening: vi.fn(),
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

vi.mock('./node-palette', () => ({
  NodePalette: () => <div>Node Palette</div>,
}))

vi.mock('./properties-panel', () => ({
  PropertiesPanel: () => <div>Properties Panel</div>,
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
  useFlowEditorActions: () => ({ saveNow: mocks.saveNow }),
  useFlowEditorNodes: () => mocks.nodes,
  useFlowEditorSelectedNodeId: () => mocks.selectedNodeId,
}))

vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionActions: () => ({
    startListening: mocks.startListening,
    stopListening: mocks.stopListening,
  }),
}))

describe('ScenarioBuilder properties panel', () => {
  beforeEach(() => {
    mocks.selectedNodeId = null
    mocks.nodes = []
    mocks.leftPanel = 'scenario'
    mocks.saveNow.mockReset()
    mocks.startListening.mockReset()
    mocks.stopListening.mockReset()
  })

  it('hides the properties panel when no node is selected', () => {
    const { queryByText, queryByTestId, queryAllByTestId } = render(<ScenarioBuilder />)

    expect(queryByText('Properties Panel')).not.toBeInTheDocument()
    expect(queryByTestId('panel-properties')).not.toBeInTheDocument()
    expect(queryAllByTestId('resize-handle')).toHaveLength(1)
  })

  it('renders the properties panel when a node is selected', () => {
    mocks.selectedNodeId = 'node-1'
    mocks.nodes = [
      {
        id: 'node-1',
        type: 'sipInstance',
        position: { x: 0, y: 0 },
        data: { label: '4300', register: true, color: '#3b82f6' },
      },
    ]

    const { getByText, getByTestId, queryAllByTestId } = render(<ScenarioBuilder />)

    expect(getByText('Properties Panel')).toBeInTheDocument()
    expect(getByTestId('panel-properties')).toBeInTheDocument()
    expect(queryAllByTestId('resize-handle')).toHaveLength(2)
  })

  it('hides the properties panel for context-only command nodes', () => {
    mocks.selectedNodeId = 'cmd-1'
    mocks.nodes = [
      {
        id: 'cmd-1',
        type: 'command',
        position: { x: 0, y: 0 },
        data: { label: 'Answer', command: 'Answer' },
      },
    ]

    const { queryByText, queryByTestId, queryAllByTestId } = render(<ScenarioBuilder />)

    expect(queryByText('Properties Panel')).not.toBeInTheDocument()
    expect(queryByTestId('panel-properties')).not.toBeInTheDocument()
    expect(queryAllByTestId('resize-handle')).toHaveLength(1)
  })

  it.each([
    { label: 'Incoming', event: 'INCOMING', data: { number: '4300' } },
    { label: 'Connected', event: 'CONNECTED', data: {} },
    { label: 'Timeout', event: 'TIMEOUT', data: { timeout: 5000 } },
    { label: 'Held', event: 'HELD', data: {} },
  ])('hides the properties panel for %s event nodes', ({ label, event, data }) => {
    mocks.selectedNodeId = 'evt-1'
    mocks.nodes = [
      {
        id: 'evt-1',
        type: 'event',
        position: { x: 0, y: 0 },
        data: { label, event, ...data },
      },
    ]

    const { queryByText, queryByTestId, queryAllByTestId } = render(<ScenarioBuilder />)

    expect(queryByText('Properties Panel')).not.toBeInTheDocument()
    expect(queryByTestId('panel-properties')).not.toBeInTheDocument()
    expect(queryAllByTestId('resize-handle')).toHaveLength(1)
  })

  it('removes the left sidebar layout when the workspace panel is closed', () => {
    mocks.leftPanel = 'closed'

    const { queryByText, queryByTestId, queryAllByTestId } = render(<ScenarioBuilder />)

    expect(queryByText('Scenario Tree')).not.toBeInTheDocument()
    expect(queryByText('Node Palette')).not.toBeInTheDocument()
    expect(queryByTestId('panel-sidebar')).not.toBeInTheDocument()
    expect(queryAllByTestId('resize-handle')).toHaveLength(0)
  })

  it('uses the shared flow sidebar width bounds when the workspace panel is open', () => {
    const { getByTestId } = render(<ScenarioBuilder />)

    expect(getByTestId('panel-sidebar')).toHaveAttribute('data-default-size', FLOW_WORKSPACE_SIDEBAR_WIDTH)
    expect(getByTestId('panel-sidebar')).toHaveAttribute('data-min-size', FLOW_WORKSPACE_SIDEBAR_MIN_WIDTH)
    expect(getByTestId('panel-sidebar')).toHaveAttribute('data-max-size', FLOW_WORKSPACE_SIDEBAR_MAX_WIDTH)
  })

  it('starts and stops execution event listening at the builder boundary', () => {
    const { unmount } = render(<ScenarioBuilder />)

    expect(mocks.startListening).toHaveBeenCalledTimes(1)

    unmount()

    expect(mocks.stopListening).toHaveBeenCalledTimes(1)
  })
})
