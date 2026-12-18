import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FlowEmptyShell } from './flow.index'
import queryClient from '@/lib/query-client'

const mocks = vi.hoisted(() => ({
  listRecentRuns: vi.fn(),
  resetForFlowRoot: vi.fn(),
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('../../bindings/teleflow/apps/app/desktop/app', () => ({ ListRecentTestRuns: mocks.listRecentRuns }))
vi.mock('@/features/scenario/components/scenario-tree', () => ({ ScenarioTree: () => <div>Scenario Tree</div> }))
vi.mock('@tanstack/react-router', async (original) => ({
  ...await original<typeof import('@tanstack/react-router')>(),
  createFileRoute: () => (config: unknown) => config,
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}))
vi.mock('@/layouts/store/workspace-panel-store', () => ({
  useWorkspacePanelActions: () => ({ resetForFlowRoot: mocks.resetForFlowRoot }),
}))
vi.mock('@/lib/i18n/provider', async () => {
  const { getTranslations } = await vi.importActual<typeof import('@/lib/i18n/messages')>('@/lib/i18n/messages')
  return { useI18n: () => ({ locale: mocks.locale, messages: getTranslations(mocks.locale) }) }
})

describe('Test dashboard', () => {
  beforeEach(() => {
    mocks.listRecentRuns.mockReset().mockResolvedValue([])
    mocks.locale = 'en'
  })

  it('filters failed runs without counting stopped tests as failures and keeps measured zero', async () => {
    const finishedAt = Date.UTC(2026, 1, 12, 12)
    mocks.listRecentRuns.mockResolvedValue([
      { id: 3, scenarioId: 'stop', scenarioName: 'Manual stop', finishedAt, execution: 'stopped', passed: false, asr: null, p95: null, mos: null },
      { id: 2, scenarioId: 'ivr', scenarioName: 'IVR timeout', finishedAt, execution: 'completed', passed: false, asr: 0, p95: null, mos: null },
      { id: 1, scenarioId: 'pbx', scenarioName: 'PBX check', finishedAt, execution: 'completed', passed: true, asr: 100, p95: 14, mos: null },
    ])
    render(<FlowEmptyShell view="results" />)
    const table = await screen.findByRole('table', { name: 'Recent SIP tests' })
    const missed = within(table).getByRole('row', { name: /IVR timeout/ })
    expect(within(missed).getByText('0%')).toBeVisible()
    expect(within(table).getByRole('row', { name: /Manual stop/ })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /Failed runs/ }))

    expect(within(table).getByRole('row', { name: /IVR timeout/ })).toBeVisible()
    expect(within(table).queryByRole('row', { name: /Manual stop|PBX check/ })).not.toBeInTheDocument()
  })

  it('offers a configured next step in Korean when no run has been saved', async () => {
    mocks.locale = 'ko'
    render(<FlowEmptyShell view="results" />)
    expect(screen.getByRole('heading', { name: '최근 SIP 테스트' })).toBeVisible()
    expect(await screen.findByText('아직 저장된 테스트가 없습니다.')).toBeVisible()
    expect(screen.getByRole('link', { name: 'PBX 설정' })).toHaveAttribute('href', '/settings/sip')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('distinguishes a load failure from an empty history and can retry', async () => {
    mocks.listRecentRuns.mockRejectedValueOnce(new Error('db unavailable'))
    render(<FlowEmptyShell view="results" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load recent tests.')
    expect(screen.queryByText('No saved tests yet.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('No saved tests yet.')).toBeVisible()
  })

  it('shares the recent-runs cache between the scenario tree and results tab', async () => {
    mocks.listRecentRuns.mockResolvedValue([{ id: 1, scenarioId: 's1', scenarioName: 'S1', finishedAt: Date.UTC(2026, 1, 12), execution: 'completed', passed: true, asr: 100, p95: 10, mos: 4 }])
    const { rerender } = render(<FlowEmptyShell />)
    await screen.findByText('Scenario Tree')
    await waitFor(() => expect(mocks.listRecentRuns).toHaveBeenCalledTimes(1))
    rerender(<FlowEmptyShell view="results" />)
    expect(await screen.findByRole('table', { name: 'Recent SIP tests' })).toBeVisible()
    expect(mocks.listRecentRuns).toHaveBeenCalledTimes(1)
    await queryClient.invalidateQueries({ queryKey: ['recent-runs'] })
    expect(mocks.listRecentRuns).toHaveBeenCalledTimes(2)
  })
})
