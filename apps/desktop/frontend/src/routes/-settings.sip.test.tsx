import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsSipPending } from './settings.sip'
import { getTranslations } from '@/lib/i18n/messages'

const mocks = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    messages: getTranslations(mocks.locale),
  }),
}))

vi.mock('@/components/route-pending', () => ({
  RoutePending: ({
    title,
    description,
  }: {
    title?: string
    description?: string
  }) => <div data-testid="route-pending" data-title={title} data-description={description} />,
}))

describe('SettingsSipPending', () => {
  beforeEach(() => {
    mocks.locale = 'en'
  })

  it('renders localized pending copy for ko', () => {
    mocks.locale = 'ko'

    render(<SettingsSipPending />)

    expect(screen.getByTestId('route-pending')).toHaveAttribute(
      'data-title',
      'PBX 설정을 불러오는 중...'
    )
    expect(screen.getByTestId('route-pending')).toHaveAttribute(
      'data-description',
      '저장된 PBX 목록을 불러오고 있습니다.'
    )
  })
})
