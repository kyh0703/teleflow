import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsGeneralPanel, SettingsGeneralPending } from './settings-general-panel';
import { getTranslations } from '@/lib/i18n/messages';

vi.mock('@/features/logs/api', () => ({
  logApi: {
    getStorage: async () => ({ bytes: 0, runs: 0, pinned: 0, retention: { days: 30, maxBytes: 1073741824, storeRaw: true } }),
    getLogDirectory: async () => '/logs',
    setLogDirectory: async (directory: string) => directory,
  },
}));

const mocks = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'ko',
  setLocale: vi.fn(),
  theme: 'system',
  setTheme: vi.fn(),
  pendingTitle: '',
  pendingDescription: '',
}));

vi.mock('@/features/settings/components/license-panel', () => ({
  LicensePanel: () => <section aria-label="License" />,
}));

vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@wailsio/runtime')>()),
  Dialogs: { OpenFile: async () => '' },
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
      runLogs: getTranslations(mocks.locale).runLogs,
      appSidebar: getTranslations(mocks.locale).appSidebar,
      settingsGeneral: {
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

describe('SettingsGeneralPanel', () => {
  beforeEach(() => {
    mocks.locale = 'en';
    mocks.theme = 'system';
    mocks.pendingTitle = 'Loading general settings...';
    mocks.pendingDescription = 'Preparing the general settings screen.';
    mocks.setLocale.mockReset();
    mocks.setTheme.mockReset();
  });

  it('offers log retention directly in settings without PBX setup', async () => {
    mocks.locale = 'ko';
    render(<SettingsGeneralPanel />);
    expect(await screen.findByLabelText('보존 기간(일)')).toHaveValue(30);
    expect(screen.getByLabelText('SIP 원문 저장')).toBeChecked();
    expect(screen.queryByRole('heading', { name: 'PBX 설정' })).toBeNull();
  });

  it('renders English copy by default and keeps the language selector on screen', () => {
    render(<SettingsGeneralPanel />);

    expect(screen.getByRole('group', { name: 'Default theme' })).toBeVisible();
    expect(screen.getByText('Language')).toBeInTheDocument();
    expect(screen.getByText('English')).toBeInTheDocument();
  });

  it('keeps a named dark preset distinct from following the system', () => {
    mocks.theme = 'dracula';
    mocks.locale = 'ko';
    render(<SettingsGeneralPanel />);

    expect(screen.getByRole('radio', { name: 'Dracula' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: '시스템' }));
    expect(mocks.setTheme).toHaveBeenCalledWith('system');
  });

  it('switches to a named preset from the general settings screen', () => {
    render(<SettingsGeneralPanel />);
    fireEvent.click(screen.getByRole('radio', { name: 'Solarized Light' }));
    expect(mocks.setTheme).toHaveBeenCalledWith('solarized-light');
  });

  it('offers Solarized Osaka as a dark preset', () => {
    render(<SettingsGeneralPanel />);
    fireEvent.click(screen.getByRole('radio', { name: 'Solarized Osaka' }));
    expect(mocks.setTheme).toHaveBeenCalledWith('solarized-osaka');
  });

  it('updates locale through the language selector', () => {
    render(<SettingsGeneralPanel />);

    fireEvent.change(screen.getByLabelText('mock-select'), { target: { value: 'ko' } });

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
