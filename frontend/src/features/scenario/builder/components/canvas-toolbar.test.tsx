import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CanvasToolbar } from './canvas-toolbar'

const mocks = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'ko',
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

describe('CanvasToolbar', () => {
  beforeEach(() => {
    mocks.locale = 'en'
  })

  it('renders icon-only controls with accessible labels', () => {
    render(
      <CanvasToolbar
        canSave
        canRun
        isRunning={false}
        onSave={vi.fn()}
        onRunToggle={vi.fn()}
        saveStatus="saved"
      />,
    )

    expect(screen.getByRole('button', { name: 'Save scenario' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run current scenario' })).toBeInTheDocument()
    expect(screen.queryByText('Save')).not.toBeInTheDocument()
    expect(screen.queryByText('Run')).not.toBeInTheDocument()
    expect(screen.queryByText('Stop')).not.toBeInTheDocument()
  })

  it('switches the run control label when a scenario is running', () => {
    render(
      <CanvasToolbar
        canSave
        canRun
        isRunning
        onSave={vi.fn()}
        onRunToggle={vi.fn()}
        saveStatus="saved"
      />,
    )

    expect(screen.getByRole('button', { name: 'Stop current scenario' })).toBeInTheDocument()
  })

  it('renders the run control as an outlined toolbar button instead of a dark filled button', () => {
    const { rerender } = render(
      <CanvasToolbar
        canSave
        canRun
        isRunning={false}
        onSave={vi.fn()}
        onRunToggle={vi.fn()}
        saveStatus="saved"
      />,
    )

    const runButton = screen.getByRole('button', { name: 'Run current scenario' })
    expect(runButton).toHaveAttribute('data-variant', 'ghost')
    expect(runButton).toHaveClass('border')
    expect(runButton).not.toHaveClass('bg-slate-950')

    rerender(
      <CanvasToolbar
        canSave
        canRun
        isRunning
        onSave={vi.fn()}
        onRunToggle={vi.fn()}
        saveStatus="saved"
      />,
    )

    const stopButton = screen.getByRole('button', { name: 'Stop current scenario' })
    expect(stopButton).toHaveAttribute('data-variant', 'ghost')
    expect(stopButton).toHaveClass('border')
    expect(stopButton).not.toHaveClass('bg-slate-900')
  })

  it('adds soft-pop hover motion classes to the toolbar controls', () => {
    render(
      <CanvasToolbar
        canSave
        canRun
        isRunning={false}
        onSave={vi.fn()}
        onRunToggle={vi.fn()}
        saveStatus="saved"
      />,
    )

    const saveButton = screen.getByRole('button', { name: 'Save scenario' })
    const runButton = screen.getByRole('button', { name: 'Run current scenario' })

    expect(saveButton).toHaveClass(
      'transition-[transform,box-shadow,background-color,border-color,color]',
      'enabled:motion-safe:hover:-translate-y-0.5',
    )
    expect(runButton).toHaveClass('group')
    expect(runButton).toHaveClass(
      'transition-[transform,box-shadow,background-color,border-color,color]',
      'enabled:motion-safe:hover:-translate-y-0.5',
    )
  })

  it('surfaces the current save status through tone metadata', () => {
    const { rerender } = render(
      <CanvasToolbar
        canSave
        canRun
        isRunning={false}
        onSave={vi.fn()}
        onRunToggle={vi.fn()}
        saveStatus="modified"
      />,
    )

    expect(screen.getByRole('button', { name: 'Save scenario' })).toHaveAttribute('data-save-status', 'modified')
    expect(screen.getByRole('button', { name: 'Save scenario' })).toHaveAttribute(
      'title',
      'Save scenario (Ctrl+S) • unsaved changes',
    )

    rerender(
      <CanvasToolbar
        canSave
        canRun
        isRunning={false}
        onSave={vi.fn()}
        onRunToggle={vi.fn()}
        saveStatus="saved"
      />,
    )

    expect(screen.getByRole('button', { name: 'Save scenario' })).toHaveAttribute('data-save-status', 'saved')
    expect(screen.getByRole('button', { name: 'Save scenario' })).toHaveAttribute(
      'title',
      'Save scenario (Ctrl+S) • saved',
    )
  })

  it('uses Korean labels and save status metadata when Korean locale is selected', () => {
    mocks.locale = 'ko'

    render(
      <CanvasToolbar
        canSave
        canRun
        isRunning={false}
        onSave={vi.fn()}
        onRunToggle={vi.fn()}
        saveStatus="modified"
      />,
    )

    expect(screen.getByRole('button', { name: '시나리오 저장' })).toHaveAttribute(
      'title',
      '시나리오 저장 (Ctrl+S) • 저장되지 않은 변경',
    )
    expect(screen.getByRole('button', { name: '현재 시나리오 실행' })).toBeInTheDocument()
  })
})
