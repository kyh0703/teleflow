import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout'
import { FlowEmptyShell } from './flow.index'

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

describe('FlowEmptyShell', () => {
  beforeEach(() => {
    mocks.resetForFlowRoot.mockReset()
  })

  it('renders a centered workspace banner and scenario sidebar shell', () => {
    render(<FlowEmptyShell />)

    expect(screen.getByText('Scenario Tree')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Design SIP dialogs with less visual noise.' })).toBeInTheDocument()
    expect(screen.getByText('Scenario')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '공지사항' })).toBeInTheDocument()
    expect(screen.getByText('외부 공지 피드')).toBeInTheDocument()
    expect(screen.getByText('릴리즈 노트')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '전체 보기' })).toHaveAttribute('href', '/flow/notices')
    expect(screen.getByTestId('home-notice-scroll')).toHaveAttribute('data-slot', 'scroll-area')
    expect(screen.getByTestId('home-notice-scroll')).toHaveClass('h-48')
    expect(screen.getByTestId('flow-sidebar-shell')).toHaveStyle({ width: FLOW_WORKSPACE_SIDEBAR_WIDTH })
    expect(mocks.resetForFlowRoot).toHaveBeenCalledTimes(1)
  })
})
