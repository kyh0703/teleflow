import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout'
import { FlowScenarioPage, FlowScenarioPendingShell } from './flow.$id'

vi.mock('@/components/route-pending', () => ({
  RoutePending: ({
    title,
    description,
    className,
  }: {
    title?: string
    description?: string
    className?: string
  }) => (
    <div
      data-testid="route-pending"
      data-title={title}
      data-description={description}
      className={className}
    />
  ),
}))

vi.mock('@/features/scenario/builder/components/scenario-builder', () => ({
  ScenarioBuilder: () => <div data-testid="scenario-builder">Scenario Builder</div>,
}))

describe('FlowScenarioPage', () => {
  it('renders the scenario builder page component', () => {
    render(<FlowScenarioPage />)

    expect(screen.getByTestId('scenario-builder')).toBeInTheDocument()
  })

  it('renders a pending shell that keeps the sidebar footprint stable', () => {
    render(<FlowScenarioPendingShell />)

    expect(screen.getByTestId('flow-sidebar-pending-shell')).toHaveStyle({
      width: FLOW_WORKSPACE_SIDEBAR_WIDTH,
    })
    expect(screen.getByTestId('route-pending')).toHaveClass('h-full')
  })
})
