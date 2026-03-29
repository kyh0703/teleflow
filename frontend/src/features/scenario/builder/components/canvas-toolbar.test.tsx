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

  it('surfaces the current save status through tone metadata', () => {
    const { rerender } = render(
      <CanvasToolbar
        mode="drag"
        canSave
        canRun
        isRunning={false}
        onModeChange={vi.fn()}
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
        mode="drag"
        canSave
        canRun
        isRunning={false}
        onModeChange={vi.fn()}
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
