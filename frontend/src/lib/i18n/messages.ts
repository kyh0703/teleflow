import type { AppLocale } from './types';

export const translations = {
  en: {
    settingsGeneral: {
      sectionTitle: 'General Settings',
      themeTitle: 'Default theme',
      themeDescription: 'Choose the default theme used across the app.',
      themeLabel: 'Default theme',
      languageTitle: 'Language',
      languageDescription: 'Choose the default language used across the app.',
      languageLabel: 'Language',
      pendingTitle: 'Loading general settings...',
      pendingDescription: 'Preparing the general settings screen.',
      themeOptions: {
        system: 'System',
        dark: 'Dark',
        light: 'Light',
      },
      languageOptions: {
        en: 'English',
        ko: 'Korean',
      },
    },
    settingsMedia: {
      emptyState: 'Global media settings will be added here in a future update.',
      pendingTitle: 'Loading media settings...',
      pendingDescription: 'Preparing the media settings screen.',
    },
    sipInstanceProperties: {
      basicInfoTitle: 'Basic Information',
      registerAuthLabel: 'Use authentication',
      connectionTitle: 'Connection Settings',
      noSipInstanceHint: 'Add a SIP instance first in Settings.',
      codecsTitle: 'Codec Priority',
    },
  },
  ko: {
    settingsGeneral: {
      sectionTitle: '기본 설정',
      themeTitle: '기본 테마',
      themeDescription: '앱에서 사용할 기본 테마를 선택합니다.',
      themeLabel: '기본 테마',
      languageTitle: '언어',
      languageDescription: '앱에서 사용할 기본 언어를 선택합니다.',
      languageLabel: '언어',
      pendingTitle: '일반 설정을 불러오는 중...',
      pendingDescription: '일반 설정 화면을 준비하고 있습니다.',
      themeOptions: {
        system: '시스템',
        dark: '다크',
        light: '라이트',
      },
      languageOptions: {
        en: 'English',
        ko: '한국어',
      },
    },
    settingsMedia: {
      emptyState: '추후 미디어 관련 전역 설정 영역을 추가할 예정입니다.',
      pendingTitle: '미디어 설정을 불러오는 중...',
      pendingDescription: '미디어 설정 화면을 준비하고 있습니다.',
    },
    sipInstanceProperties: {
      basicInfoTitle: '기본 정보',
      registerAuthLabel: '인증 사용',
      connectionTitle: '연결 설정',
      noSipInstanceHint: 'Settings에서 SIP 인스턴스를 먼저 추가해 주세요.',
      codecsTitle: '코덱 우선순위',
    },
  },
} satisfies Record<AppLocale, {
  settingsGeneral: {
    sectionTitle: string;
    themeTitle: string;
    themeDescription: string;
    themeLabel: string;
    languageTitle: string;
    languageDescription: string;
    languageLabel: string;
    pendingTitle: string;
    pendingDescription: string;
    themeOptions: Record<'system' | 'dark' | 'light', string>;
    languageOptions: Record<AppLocale, string>;
  };
  settingsMedia: {
    emptyState: string;
    pendingTitle: string;
    pendingDescription: string;
  };
  sipInstanceProperties: {
    basicInfoTitle: string;
    registerAuthLabel: string;
    connectionTitle: string;
    noSipInstanceHint: string;
    codecsTitle: string;
  };
}>;

export function getTranslations(locale: AppLocale) {
  return translations[locale];
}
