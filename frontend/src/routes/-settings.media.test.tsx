import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SettingsMediaPage, SettingsMediaPending } from './settings.media';

const mocks = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'ko',
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    messages: {
      settingsMedia: {
        emptyState:
          mocks.locale === 'en'
            ? 'Global media settings will be added here in a future update.'
            : '추후 미디어 관련 전역 설정 영역을 추가할 예정입니다.',
        pendingTitle:
          mocks.locale === 'en'
            ? 'Loading media settings...'
            : '미디어 설정을 불러오는 중...',
        pendingDescription:
          mocks.locale === 'en'
            ? 'Preparing the media settings screen.'
            : '미디어 설정 화면을 준비하고 있습니다.',
      },
    },
  }),
}));

vi.mock('@/components/route-pending', () => ({
  RoutePending: ({
    title,
    description,
  }: {
    title?: string;
    description?: string;
  }) => <div data-testid="route-pending" data-title={title} data-description={description} />,
}));

describe('SettingsMediaPage', () => {
  it('renders English media copy when locale is en', () => {
    render(<SettingsMediaPage />);

    expect(
      screen.getByText('Global media settings will be added here in a future update.')
    ).toBeInTheDocument();
  });
});

describe('SettingsMediaPending', () => {
  it('renders localized pending copy for ko', () => {
    mocks.locale = 'ko';

    render(<SettingsMediaPending />);

    expect(screen.getByTestId('route-pending')).toHaveAttribute(
      'data-title',
      '미디어 설정을 불러오는 중...'
    );
    expect(screen.getByTestId('route-pending')).toHaveAttribute(
      'data-description',
      '미디어 설정 화면을 준비하고 있습니다.'
    );
  });
});
