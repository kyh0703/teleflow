import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ScenarioBuilder } from './scenario-builder'

const mocks = vi.hoisted(() => ({
  selectedNodeId: null as string | null,
  saveNow: vi.fn(),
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
  ResizablePanel: ({ children, id }: { children: React.ReactNode; id?: string }) => <div data-testid={id ? `panel-${id}` : undefined}>{children}</div>,
  ResizableHandle: () => <div data-testid="resize-handle" />,
}))

vi.mock('@/components/ui/theme-toggle', () => ({
  ThemeToggle: () => <div>Theme Toggle</div>,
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

vi.mock('@/features/execution/components/execution-toolbar', () => ({
  ExecutionToolbar: () => <div>Execution Toolbar</div>,
}))

vi.mock('../lib/backend-contract', () => ({
  validateBackendContract: vi.fn().mockResolvedValue([]),
}))

vi.mock('@/features/scenario/store/scenario-store', () => ({
  useScenarioCurrentScenarioId: () => 'scenario-1',
  useScenarioCurrentScenarioName: () => 'Scenario 1',
  useScenarioSaveStatus: () => 'saved',
}))

vi.mock('../store/flow-editor-context', () => ({
  useFlowEditorActions: () => ({ saveNow: mocks.saveNow }),
  useFlowEditorSelectedNodeId: () => mocks.selectedNodeId,
}))

describe('ScenarioBuilder properties panel', () => {
  beforeEach(() => {
    mocks.selectedNodeId = null
    mocks.saveNow.mockReset()
  })

  it('hides the properties panel when no node is selected', () => {
    const { queryByText, queryByTestId, queryAllByTestId } = render(
      <ScenarioBuilder activePanel="scenario" />,
    )

    expect(queryByText('Properties Panel')).not.toBeInTheDocument()
    expect(queryByTestId('panel-properties')).not.toBeInTheDocument()
    expect(queryAllByTestId('resize-handle')).toHaveLength(1)
  })

  it('renders the properties panel when a node is selected', () => {
    mocks.selectedNodeId = 'node-1'

    const { getByText, getByTestId, queryAllByTestId } = render(
      <ScenarioBuilder activePanel="scenario" />,
    )

    expect(getByText('Properties Panel')).toBeInTheDocument()
    expect(getByTestId('panel-properties')).toBeInTheDocument()
    expect(queryAllByTestId('resize-handle')).toHaveLength(2)
  })

  it('removes the left sidebar layout when activePanel is null', () => {
    const { queryByText, queryByTestId, queryAllByTestId } = render(<ScenarioBuilder activePanel={null} />)

    expect(queryByText('Scenario Tree')).not.toBeInTheDocument()
    expect(queryByText('Node Palette')).not.toBeInTheDocument()
    expect(queryByTestId('panel-sidebar')).not.toBeInTheDocument()
    expect(queryAllByTestId('resize-handle')).toHaveLength(0)
  })
})
