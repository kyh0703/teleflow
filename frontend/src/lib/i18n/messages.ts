import type { AppLocale } from './types';

export const translations = {
  en: {
    settingsLayout: {
      title: 'Settings',
      tabs: {
        general: 'General',
        sip: 'SIP',
        media: 'Media',
      },
      titles: {
        general: 'General',
        sip: 'SIP Settings',
        media: 'Media',
      },
      emptySelection: 'Select a settings category on the left.',
    },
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
    settingsSip: {
      sectionTitle: 'PBX Settings',
      addButton: 'Add',
      pendingTitle: 'Loading SIP settings...',
      pendingDescription: 'Preparing the SIP settings screen.',
      addSuccess: 'Added a new SIP instance.',
      removeConfirm: 'Delete "{name}" instance?',
      unnamedInstance: 'Unnamed SIP',
      removeSuccess: 'Deleted the SIP instance.',
      emptyState: 'There are no SIP instances yet. Start with the "Add" button in the top right.',
      deleteLabel: 'Delete SIP instance',
      deleteTitle: 'Delete',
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
    settingsLayout: {
      title: '설정',
      tabs: {
        general: 'General',
        sip: 'SIP',
        media: 'Media',
      },
      titles: {
        general: 'General',
        sip: 'SIP 설정',
        media: 'Media',
      },
      emptySelection: '왼쪽에서 설정 카테고리를 선택해 주세요.',
    },
    settingsGeneral: {
      sectionTitle: '기본 설정',
      themeTitle: '기본 테마',
      themeDescription: '앱 전체에서 사용할 기본 테마를 선택합니다.',
      themeLabel: '기본 테마',
      languageTitle: '언어',
      languageDescription: '앱 전체에서 사용할 기본 언어를 선택합니다.',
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
      emptyState: '전역 미디어 설정은 추후 업데이트에서 추가될 예정입니다.',
      pendingTitle: '미디어 설정을 불러오는 중...',
      pendingDescription: '미디어 설정 화면을 준비하고 있습니다.',
    },
    settingsSip: {
      sectionTitle: 'PBX 설정',
      addButton: '추가',
      pendingTitle: 'SIP 설정을 불러오는 중...',
      pendingDescription: 'SIP 설정 화면을 준비하고 있습니다.',
      addSuccess: '새 SIP 인스턴스를 추가했습니다.',
      removeConfirm: '"{name}" 인스턴스를 삭제할까요?',
      unnamedInstance: '이름 없는 SIP',
      removeSuccess: 'SIP 인스턴스를 삭제했습니다.',
      emptyState: '아직 등록된 SIP 인스턴스가 없습니다. 우측 상단의 "추가" 버튼으로 시작하세요.',
      deleteLabel: 'SIP 인스턴스 삭제',
      deleteTitle: '삭제',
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
  settingsLayout: {
    title: string;
    tabs: Record<'general' | 'sip' | 'media', string>;
    titles: Record<'general' | 'sip' | 'media', string>;
    emptySelection: string;
  };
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
  settingsSip: {
    sectionTitle: string;
    addButton: string;
    pendingTitle: string;
    pendingDescription: string;
    addSuccess: string;
    removeConfirm: string;
    unnamedInstance: string;
    removeSuccess: string;
    emptyState: string;
    deleteLabel: string;
    deleteTitle: string;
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
