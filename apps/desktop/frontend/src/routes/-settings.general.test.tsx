import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsGeneralPage, SettingsGeneralPending } from './settings.general';

const mocks = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'ko',
  setLocale: vi.fn(),
  theme: 'system',
  setTheme: vi.fn(),
  pendingTitle: '',
  pendingDescription: '',
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: mocks.theme,
    setTheme: mocks.setTheme,
  }),
}));

vi.mock('@/features/update/components/update-settings-card', () => ({
  UpdateSettingsCard: () => <div>Update Settings</div>,
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: mocks.locale,
    setLocale: mocks.setLocale,
    messages: {
      settingsGeneral: {
        sectionTitle: mocks.locale === 'en' ? 'General Settings' : '기본 설정',
        themeTitle: mocks.locale === 'en' ? 'Default theme' : '기본 테마',
        themeDescription:
          mocks.locale === 'en'
            ? 'Choose the default theme used across the app.'
            : '앱에서 사용할 기본 테마를 선택합니다.',
        themeLabel: mocks.locale === 'en' ? 'Default theme' : '기본 테마',
        languageTitle: mocks.locale === 'en' ? 'Language' : '언어',
        languageDescription:
          mocks.locale === 'en'
            ? 'Choose the default language used across the app.'
            : '앱에서 사용할 기본 언어를 선택합니다.',
        languageLabel: mocks.locale === 'en' ? 'Language' : '언어',
        pendingTitle: mocks.pendingTitle,
        pendingDescription: mocks.pendingDescription,
        themeOptions: {
          system: mocks.locale === 'en' ? 'System' : '시스템',
          dark: mocks.locale === 'en' ? 'Dark' : '다크',
          light: mocks.locale === 'en' ? 'Light' : '라이트',
        },
        languageOptions: {
          en: 'English',
          ko: mocks.locale === 'en' ? 'Korean' : '한국어',
        },
      },
    },
  }),
}));

vi.mock('@/components/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    children: React.ReactNode;
  }) => (
    <select
      aria-label="mock-select"
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {children}
    </select>
  ),
  SelectTrigger: ({ children, ...props }: React.ComponentProps<'div'>) => <div {...props}>{children}</div>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({
    value,
    children,
  }: {
    value: string;
    children: React.ReactNode;
  }) => <option value={value}>{children}</option>,
}));

vi.mock('@/components/route-pending', () => ({
  RoutePending: ({
    title,
    description,
  }: {
    title?: string;
    description?: string;
  }) => (
    <div data-testid="route-pending" data-title={title} data-description={description} />
  ),
}));

describe('SettingsGeneralPage', () => {
  beforeEach(() => {
    mocks.locale = 'en';
    mocks.theme = 'system';
    mocks.pendingTitle = 'Loading general settings...';
    mocks.pendingDescription = 'Preparing the general settings screen.';
    mocks.setLocale.mockReset();
    mocks.setTheme.mockReset();
  });

  it('renders English copy by default and keeps the language selector on screen', () => {
    render(<SettingsGeneralPage />);

    expect(screen.getByRole('heading', { name: 'General Settings' })).toBeInTheDocument();
    expect(screen.getByText('Default theme')).toBeInTheDocument();
    expect(screen.getByText('Language')).toBeInTheDocument();
    expect(screen.getByText('English')).toBeInTheDocument();
  });

  it('updates locale through the language selector', () => {
    render(<SettingsGeneralPage />);

    const selects = screen.getAllByLabelText('mock-select');

    fireEvent.change(selects[1], { target: { value: 'ko' } });

    expect(mocks.setLocale).toHaveBeenCalledWith('ko');
  });
});

describe('SettingsGeneralPending', () => {
  it('passes localized pending copy into RoutePending', () => {
    mocks.locale = 'ko';
    mocks.pendingTitle = '일반 설정을 불러오는 중...';
    mocks.pendingDescription = '일반 설정 화면을 준비하고 있습니다.';

    render(<SettingsGeneralPending />);

    expect(screen.getByTestId('route-pending')).toHaveAttribute(
      'data-title',
      '일반 설정을 불러오는 중...'
    );
    expect(screen.getByTestId('route-pending')).toHaveAttribute(
      'data-description',
      '일반 설정 화면을 준비하고 있습니다.'
    );
  });
});
