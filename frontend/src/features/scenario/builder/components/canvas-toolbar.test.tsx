import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { CanvasToolbar } from './canvas-toolbar'

describe('CanvasToolbar', () => {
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
      'enabled:motion-safe:hover:scale-[1.02]',
    )
    expect(runButton).toHaveClass('group')
    expect(runButton).toHaveClass(
      'transition-[transform,box-shadow,background-color,border-color,color]',
      'enabled:motion-safe:hover:-translate-y-0.5',
      'enabled:motion-safe:hover:scale-[1.02]',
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
})
