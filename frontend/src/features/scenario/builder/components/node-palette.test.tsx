import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { NodePalette } from './node-palette'

function createDragEvent() {
  const store = new Map<string, string>()

  return {
    dataTransfer: {
      effectAllowed: '',
      setData: (format: string, value: string) => {
        store.set(format, value)
      },
      getData: (format: string) => store.get(format) ?? '',
    },
  }
}

describe('NodePalette drag and drop', () => {
  it('uses the React Flow dataTransfer payload without requiring a provider', () => {
    render(<NodePalette />)

    const item = screen.getByText('MakeCall').closest('[draggable="true"]')
    expect(item).not.toBeNull()

    const dragEvent = createDragEvent()
    fireEvent.dragStart(item as Element, dragEvent)

    expect(dragEvent.dataTransfer.getData('application/reactflow')).toBe('command-MakeCall')
    expect(dragEvent.dataTransfer.effectAllowed).toBe('move')
  })

  it('keeps the Start item in the command palette while preserving the sipInstance payload', () => {
    render(<NodePalette />)

    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument()

    const item = screen.getByText('Start').closest('[draggable="true"]')
    expect(item).not.toBeNull()

    const dragEvent = createDragEvent()
    fireEvent.dragStart(item as Element, dragEvent)

    expect(dragEvent.dataTransfer.getData('application/reactflow')).toBe('sipInstance')
    expect(dragEvent.dataTransfer.effectAllowed).toBe('move')
  })

  it('uses refreshed command contrast classes for the command palette', () => {
    render(<NodePalette />)

    expect(screen.getByRole('button', { name: 'Commands' })).toHaveClass('text-[var(--accent-text)]')
    expect(screen.getByText('MakeCall').closest('[draggable="true"]')).toHaveClass(
      'border-border',
      'bg-card',
      'text-foreground'
    )
  })

  it('shows the Alerted event in the event palette', () => {
    render(<NodePalette />)

    expect(screen.getByText('Alerted')).toBeInTheDocument()
  })

  it('shows the Ringing command in the command palette', () => {
    render(<NodePalette />)

    expect(screen.getByText('Ringing')).toBeInTheDocument()
  })
})
