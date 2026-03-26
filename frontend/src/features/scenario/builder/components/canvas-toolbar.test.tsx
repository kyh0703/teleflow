import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { CanvasToolbar } from './canvas-toolbar'

describe('CanvasToolbar', () => {
  it('renders icon-only controls with accessible labels', () => {
    render(
      <CanvasToolbar
        mode="drag"
        canSave
        canRun
        isRunning={false}
        onModeChange={vi.fn()}
        onSave={vi.fn()}
        onRunToggle={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: 'Toggle interaction mode' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save scenario' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run current scenario' })).toBeInTheDocument()
    expect(screen.queryByText('Save')).not.toBeInTheDocument()
    expect(screen.queryByText('Run')).not.toBeInTheDocument()
    expect(screen.queryByText('Stop')).not.toBeInTheDocument()
  })

  it('marks link mode on the single toggle state', () => {
    render(
      <CanvasToolbar
        mode="connect"
        canSave
        canRun
        isRunning={false}
        onModeChange={vi.fn()}
        onSave={vi.fn()}
        onRunToggle={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: 'Toggle interaction mode' })).toHaveAttribute('aria-pressed', 'true')
  })
})
