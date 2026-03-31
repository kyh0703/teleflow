import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout'
import { FlowEmptyShell } from './flow.index'

vi.mock('@/features/scenario/components/scenario-tree', () => ({
  ScenarioTree: () => <div>Scenario Tree</div>,
}))

describe('FlowEmptyShell', () => {
  it('renders a centered workspace banner and scenario sidebar shell', () => {
    render(<FlowEmptyShell />)

    expect(screen.getByText('Scenario Tree')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Design the next SIP dialog without the noise.' })).toBeInTheDocument()
    expect(screen.getByText('1. Create or pick a scenario')).toBeInTheDocument()
    expect(screen.getByTestId('flow-sidebar-shell')).toHaveStyle({ width: FLOW_WORKSPACE_SIDEBAR_WIDTH })
  })
})
