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

function expectDrag(label: string, payload: string) {
  const item = screen.getByText(label)
  expect(item.closest('[draggable="true"]')).not.toBeNull()

  const drag = createDragEvent()
  fireEvent.dragStart(item, drag)

  expect(drag.dataTransfer.getData('application/reactflow')).toBe(payload)
  expect(drag.dataTransfer.effectAllowed).toBe('move')
}

describe('NodePalette', () => {
  beforeEach(() => {
    mocks.locale = 'en'
  })

  it('shows only the selected category and keeps start nodes out of commands', () => {
    render(<NodePalette onAdd={vi.fn()} />)

    const instances = screen.getByRole('tabpanel', { name: 'Instances' })
    expect(within(instances).queryByText('MakeCall')).not.toBeInTheDocument()
    expectDrag('Phone', 'phone')
    expectDrag('Trunk', 'trunk')
    expectDrag('Phone Pool', 'phonePool')
    expectDrag('Trunk Pool', 'trunkPool')

    fireEvent.click(screen.getByRole('tab', { name: 'Commands' }))

    const commands = screen.getByRole('tabpanel', { name: 'Commands' })
    expect(screen.queryByRole('tabpanel', { name: 'Instances' })).not.toBeInTheDocument()
    expect(within(commands).queryByText('Phone Pool')).not.toBeInTheDocument()
    expect(within(commands).queryByText('Trunk Pool')).not.toBeInTheDocument()
    expectDrag('MakeCall', 'command-MakeCall')
    expectDrag('Ringing', 'command-Ringing')
    expectDrag('Release', 'command-Release')
    expectDrag('Cancel', 'command-Cancel')
    expectDrag('Reject', 'command-Reject')
    expectDrag('REFER remote dial', 'command-ReferCall')
    expectDrag('Accept REFER and dial', 'command-AcceptRefer')
    expectDrag('Update WAN IP', 'command-UpdateWANIP')
  })

  it('offers Cancel on a pending call and starts a new call rather than media after cancellation', () => {
    const onAdd = vi.fn()
    const source = { id: 'alerted', type: 'event', data: { event: 'Alerted' }, position: { x: 0, y: 0 } }
    const { rerender } = render(<NodePalette onAdd={onAdd} source={source} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onAdd).toHaveBeenCalledExactlyOnceWith('command-Cancel')
    rerender(<NodePalette onAdd={onAdd} source={{ ...source, type: 'command', data: { command: 'Cancel' } }} />)
    expect(screen.getByRole('button', { name: 'MakeCall' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Release' })).not.toBeInTheDocument()
  })

  it('does not suggest another hangup after playing until peer BYE', () => {
    const source = { id: 'media', type: 'command', data: { command: 'PlayAudio', playbackMode: 'until_bye' }, position: { x: 0, y: 0 } }
    const onAdd = vi.fn()
    const { rerender } = render(<NodePalette onAdd={onAdd} source={source} />)
    expect(screen.getByRole('button', { name: 'MakeCall' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Release' })).toBeNull()
    rerender(<NodePalette onAdd={onAdd} source={{ ...source, data: { command: 'PlayAudio', playbackMode: 'loop' } }} />)
    expect(screen.getByRole('button', { name: 'Release' })).toBeVisible()
  })

  it('lets keyboard users switch from commands to draggable events', async () => {
    render(<NodePalette onAdd={vi.fn()} />)
    const commands = screen.getByRole('tab', { name: 'Commands' })
    fireEvent.click(commands)
    fireEvent.keyDown(commands, { key: 'ArrowRight' })

    expect(await screen.findByRole('tab', { name: 'Events', selected: true })).toHaveFocus()
    expect(screen.queryByRole('tabpanel', { name: 'Commands' })).not.toBeInTheDocument()
    expectDrag('Alerted', 'event-Alerted')
    expectDrag('DtmfReceived', 'event-DtmfReceived')
    expectDrag('ReInviteReceived', 'event-ReInviteReceived')
  })

  it('finds commands across categories and distinguishes clicking from dragging', () => {
    const onAdd = vi.fn()
    render(<NodePalette onAdd={onAdd} />)
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'refer' } })
    expect(screen.queryByRole('button', { name: 'Phone' })).not.toBeInTheDocument()
    expectDrag('Accept REFER and dial', 'command-AcceptRefer')
    expect(onAdd).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Accept REFER and dial' }))
    expect(onAdd).toHaveBeenCalledExactlyOnceWith('command-AcceptRefer')
  })

  it('does not insert a stale result when the search has no matches', () => {
    const onAdd = vi.fn()
    render(<NodePalette onAdd={onAdd} />)
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'Timeout' } })
    fireEvent.change(search, { target: { value: 'nothing matched' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onAdd).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toBeVisible()
    fireEvent.change(search, { target: { value: 'timeout' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onAdd).toHaveBeenCalledExactlyOnceWith('event-Timeout')
  })

  it('uses localized category controls without translating SIP component labels', () => {
    mocks.locale = 'ko'
    render(<NodePalette onAdd={vi.fn()} />)

    expect(screen.getByRole('tab', { name: '인스턴스', selected: true })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: '명령' }))
    expectDrag('MakeCall', 'command-MakeCall')
    fireEvent.click(screen.getByRole('tab', { name: '이벤트' }))
    expectDrag('Alerted', 'event-Alerted')
  })
})
