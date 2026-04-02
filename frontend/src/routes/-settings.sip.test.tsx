import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsSipPending } from './settings.sip'

const mocks = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'ko',
}))

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    messages: {
      settingsSip: {
        pendingTitle: mocks.locale === 'en' ? 'Loading SIP settings...' : 'SIP 설정을 불러오는 중...',
        pendingDescription:
          mocks.locale === 'en'
            ? 'Preparing the SIP settings screen.'
            : 'SIP 설정 화면을 준비하고 있습니다.',
      },
    },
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
      'SIP 설정을 불러오는 중...'
    )
    expect(screen.getByTestId('route-pending')).toHaveAttribute(
      'data-description',
      'SIP 설정 화면을 준비하고 있습니다.'
    )
  })
})
