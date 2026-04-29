import { fireEvent, render, screen, within } from '@testing-library/react'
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

  it('keeps instance start items separate from commands while preserving source payloads', () => {
    render(<NodePalette />)

    const instanceItems = screen.getByRole('group', { name: 'Instances items' })
    const commandItems = screen.getByRole('group', { name: 'Commands items' })

    expect(within(instanceItems).getByText('SIP DEVICE')).toBeInTheDocument()
    expect(within(instanceItems).getByText('SIP POOL')).toBeInTheDocument()
    expect(within(commandItems).queryByText('SIP DEVICE')).not.toBeInTheDocument()
    expect(within(commandItems).queryByText('SIP POOL')).not.toBeInTheDocument()

    const startItem = within(instanceItems).getByText('SIP DEVICE').closest('[draggable="true"]')
    expect(startItem).not.toBeNull()

    const startDragEvent = createDragEvent()
    fireEvent.dragStart(startItem as Element, startDragEvent)

    expect(startDragEvent.dataTransfer.getData('application/reactflow')).toBe('sipInstance')
    expect(startDragEvent.dataTransfer.effectAllowed).toBe('move')

    const numberPoolItem = within(instanceItems).getByText('SIP POOL').closest('[draggable="true"]')
    expect(numberPoolItem).not.toBeNull()

    const numberPoolDragEvent = createDragEvent()
    fireEvent.dragStart(numberPoolItem as Element, numberPoolDragEvent)

    expect(numberPoolDragEvent.dataTransfer.getData('application/reactflow')).toBe('startPool')
    expect(numberPoolDragEvent.dataTransfer.effectAllowed).toBe('move')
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
