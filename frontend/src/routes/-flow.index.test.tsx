import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { FLOW_WORKSPACE_SIDEBAR_WIDTH } from '@/layouts/flow-workspace-layout'
import { FlowEmptyShell } from './flow.index'

const mocks = vi.hoisted(() => ({
  resetForFlowRoot: vi.fn(),
  locale: 'en' as 'en' | 'ko',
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

describe('FlowEmptyShell', () => {
  beforeEach(() => {
    mocks.resetForFlowRoot.mockReset()
    mocks.locale = 'en'
  })

  it('renders a centered workspace banner and scenario sidebar shell', () => {
    render(<FlowEmptyShell />)

    expect(screen.getByText('Scenario Tree')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Design SIP dialogs with less visual noise.' })).toBeInTheDocument()
    expect(screen.getByText('Scenario')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Notices' })).toBeInTheDocument()
    expect(screen.getByText('External notice feed')).toBeInTheDocument()
    expect(screen.getByText('Release notes')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View all' })).toHaveAttribute('href', '/flow/notices')
    expect(screen.getByTestId('home-notice-scroll')).toHaveAttribute('data-slot', 'scroll-area')
    expect(screen.getByTestId('home-notice-scroll')).toHaveClass('h-48')
    expect(screen.getByTestId('flow-sidebar-shell')).toHaveStyle({ width: FLOW_WORKSPACE_SIDEBAR_WIDTH })
    expect(mocks.resetForFlowRoot).toHaveBeenCalledTimes(1)
  })

  it('renders core home copy in Korean when Korean locale is selected', () => {
    mocks.locale = 'ko'

    render(<FlowEmptyShell />)

    expect(screen.getByRole('heading', { name: 'SIP 통화 흐름을 더 명확하게 설계하세요.' })).toBeInTheDocument()
    expect(screen.getByText('시나리오')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '전체 보기' })).toHaveAttribute('href', '/flow/notices')
  })
})
