import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout'
import { FlowEmptyShell } from './flow.index'

const mocks = vi.hoisted(() => ({
  resetForFlowRoot: vi.fn(),
}))

vi.mock('@/features/scenario/components/scenario-tree', () => ({
  ScenarioTree: () => <div>Scenario Tree</div>,
}))

vi.mock('@/layouts/store/workspace-panel-store', () => ({
  useWorkspacePanelActions: () => ({
    resetForFlowRoot: mocks.resetForFlowRoot,
  }),
}))

describe('FlowEmptyShell', () => {
  beforeEach(() => {
    mocks.resetForFlowRoot.mockReset()
  })

  it('renders a centered workspace banner and scenario sidebar shell', () => {
    render(<FlowEmptyShell />)

    expect(screen.getByText('Scenario Tree')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Design the next SIP dialog without the noise.' })).toBeInTheDocument()
    expect(screen.getByText('1. Create or pick a scenario')).toBeInTheDocument()
    expect(screen.getByTestId('flow-sidebar-shell')).toHaveStyle({ width: FLOW_WORKSPACE_SIDEBAR_WIDTH })
    expect(mocks.resetForFlowRoot).toHaveBeenCalledTimes(1)
  })
})
