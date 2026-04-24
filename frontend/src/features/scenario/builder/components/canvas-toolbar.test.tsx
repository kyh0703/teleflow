import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { CanvasToolbar } from './canvas-toolbar'

describe('CanvasToolbar', () => {
  it('renders icon-only controls with accessible labels', () => {
    render(
      <CanvasToolbar
        canRun
        isRunning={false}
        onRunToggle={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: 'Run current scenario' })).toBeInTheDocument()
    expect(screen.queryByText('Save')).not.toBeInTheDocument()
    expect(screen.queryByText('Run')).not.toBeInTheDocument()
    expect(screen.queryByText('Stop')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save scenario' })).not.toBeInTheDocument()
  })

  it('switches the run control label when a scenario is running', () => {
    render(
      <CanvasToolbar
        canRun
        isRunning
        onRunToggle={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: 'Stop current scenario' })).toBeInTheDocument()
  })

  it('renders the run control as an outlined toolbar button instead of a dark filled button', () => {
    const { rerender } = render(
      <CanvasToolbar
        canRun
        isRunning={false}
        onRunToggle={vi.fn()}
      />,
    )

    const runButton = screen.getByRole('button', { name: 'Run current scenario' })
    expect(runButton).toHaveAttribute('data-variant', 'ghost')
    expect(runButton).toHaveClass('border')
    expect(runButton).not.toHaveClass('bg-slate-950')

    rerender(
      <CanvasToolbar
        canRun
        isRunning
        onRunToggle={vi.fn()}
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
        canRun
        isRunning={false}
        onRunToggle={vi.fn()}
      />,
    )

    const runButton = screen.getByRole('button', { name: 'Run current scenario' })

    expect(runButton).toHaveClass('group')
    expect(runButton).toHaveClass(
      'transition-[transform,box-shadow,background-color,border-color,color]',
      'enabled:motion-safe:hover:-translate-y-0.5',
    )
  })
})
