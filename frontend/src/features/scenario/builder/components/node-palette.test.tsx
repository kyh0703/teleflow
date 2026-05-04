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

    expect(within(instanceItems).getByText('SIP')).toBeInTheDocument()
    expect(within(instanceItems).getByText('SIP Pool')).toBeInTheDocument()
    expect(within(commandItems).queryByText('SIP')).not.toBeInTheDocument()
    expect(within(commandItems).queryByText('SIP Pool')).not.toBeInTheDocument()

    const startItem = within(instanceItems).getByText('SIP').closest('[draggable="true"]')
    expect(startItem).not.toBeNull()

    const startDragEvent = createDragEvent()
    fireEvent.dragStart(startItem as Element, startDragEvent)

    expect(startDragEvent.dataTransfer.getData('application/reactflow')).toBe('sipInstance')
    expect(startDragEvent.dataTransfer.effectAllowed).toBe('move')

    const numberPoolItem = within(instanceItems).getByText('SIP Pool').closest('[draggable="true"]')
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

  it('uses Korean section labels while preserving domain item labels', () => {
    mocks.locale = 'ko'

    render(<NodePalette />)

    expect(screen.getByRole('group', { name: '인스턴스 items' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '명령' })).toBeInTheDocument()
    expect(screen.getByText('MakeCall')).toBeInTheDocument()
  })
})
