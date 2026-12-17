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

  it('keeps the accessible actions distinct from the short captions', () => {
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
    expect(screen.getByRole('button', { name: 'Save scenario' })).toHaveTextContent('Save')
    expect(screen.getByRole('button', { name: 'Run current scenario' })).toHaveTextContent('Run')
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
