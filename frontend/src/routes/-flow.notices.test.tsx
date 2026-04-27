import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout'
import { FlowNoticesPage } from './flow.notices'

const mocks = vi.hoisted(() => ({
  resetForFlowRoot: vi.fn(),
}))

vi.mock('@/features/scenario/components/scenario-tree', () => ({
  ScenarioTree: () => <div>Scenario Tree</div>,
}))

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (config: unknown) => config,
  Link: ({ children, to, className }: { children: ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))

vi.mock('@/layouts/store/workspace-panel-store', () => ({
  useWorkspacePanelActions: () => ({
    resetForFlowRoot: mocks.resetForFlowRoot,
  }),
}))

describe('FlowNoticesPage', () => {
  beforeEach(() => {
    mocks.resetForFlowRoot.mockReset()
  })

  it('renders the full notices page with the flow sidebar shell', () => {
    render(<FlowNoticesPage />)

    expect(screen.getByText('Scenario Tree')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '공지사항 전체보기', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('외부 공지 피드')).toBeInTheDocument()
    expect(screen.getByText('릴리즈 노트')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Flow' })).toHaveAttribute('href', '/flow')
    expect(screen.getByTestId('flow-notices-scroll')).toHaveAttribute('data-slot', 'scroll-area')
    expect(screen.getByTestId('flow-notices-scroll')).toHaveClass('min-h-64', 'max-h-[34rem]')
    expect(screen.getByTestId('flow-sidebar-shell')).toHaveStyle({ width: FLOW_WORKSPACE_SIDEBAR_WIDTH })
    expect(mocks.resetForFlowRoot).toHaveBeenCalledTimes(1)
  })
})
