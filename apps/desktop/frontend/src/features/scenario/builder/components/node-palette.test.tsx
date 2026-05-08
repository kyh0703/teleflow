import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NodePalette } from './node-palette'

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
  beforeEach(() => {
    mocks.locale = 'en'
  })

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

    expect(within(instanceItems).getByText('Phone')).toBeInTheDocument()
    expect(within(instanceItems).getByText('Trunk')).toBeInTheDocument()
    expect(within(instanceItems).getByText('Phone Pool')).toBeInTheDocument()
    expect(within(instanceItems).getByText('Trunk Pool')).toBeInTheDocument()
    expect(within(commandItems).queryByText('Phone Pool')).not.toBeInTheDocument()
    expect(within(commandItems).queryByText('Trunk Pool')).not.toBeInTheDocument()

    const startItem = within(instanceItems).getByText('Phone').closest('[draggable="true"]')
    expect(startItem).not.toBeNull()

    const startDragEvent = createDragEvent()
    fireEvent.dragStart(startItem as Element, startDragEvent)

    expect(startDragEvent.dataTransfer.getData('application/reactflow')).toBe('phone')
    expect(startDragEvent.dataTransfer.effectAllowed).toBe('move')

    const trunkItem = within(instanceItems).getByText('Trunk').closest('[draggable="true"]')
    expect(trunkItem).not.toBeNull()

    const trunkDragEvent = createDragEvent()
    fireEvent.dragStart(trunkItem as Element, trunkDragEvent)

    expect(trunkDragEvent.dataTransfer.getData('application/reactflow')).toBe('trunk')
    expect(trunkDragEvent.dataTransfer.effectAllowed).toBe('move')

    const numberPoolItem = within(instanceItems).getByText('Phone Pool').closest('[draggable="true"]')
    expect(numberPoolItem).not.toBeNull()

    const numberPoolDragEvent = createDragEvent()
    fireEvent.dragStart(numberPoolItem as Element, numberPoolDragEvent)

    expect(numberPoolDragEvent.dataTransfer.getData('application/reactflow')).toBe('phonePool')
    expect(numberPoolDragEvent.dataTransfer.effectAllowed).toBe('move')

    const trunkPoolItem = within(instanceItems).getByText('Trunk Pool').closest('[draggable="true"]')
    expect(trunkPoolItem).not.toBeNull()

    const trunkPoolDragEvent = createDragEvent()
    fireEvent.dragStart(trunkPoolItem as Element, trunkPoolDragEvent)

    expect(trunkPoolDragEvent.dataTransfer.getData('application/reactflow')).toBe('trunkPool')
    expect(trunkPoolDragEvent.dataTransfer.effectAllowed).toBe('move')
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

  it('uses Korean section labels while preserving domain item labels', () => {
    mocks.locale = 'ko'

    render(<NodePalette />)

    expect(screen.getByRole('group', { name: '인스턴스 items' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '명령' })).toBeInTheDocument()
    expect(screen.getByText('MakeCall')).toBeInTheDocument()
  })
})
