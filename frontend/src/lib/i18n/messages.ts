import type { AppLocale } from './types';

export const translations = {
  en: {
    settingsLayout: {
      title: 'Settings',
      tabs: {
        general: 'General',
        sip: 'SIP',
      },
      titles: {
        general: 'General',
        sip: 'SIP Settings',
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
      updates: {
        title: 'Application updates',
        description: 'Store an update manifest URL and compare it with the current app version.',
        placeholder: 'https://updates.example.com/teleflow/update.json',
        inputLabel: 'Update manifest URL',
        save: 'Save',
        check: 'Check',
        saveSuccess: 'Update manifest URL saved.',
        appVersion: 'App',
        platform: 'Platform',
        status: 'Status',
        statusIdle: 'No update check yet.',
        statusCurrent: 'You are up to date.',
        statusAvailable: 'Version {version} is available.',
        statusError: 'Update check failed.',
      },
    },
    settingsSip: {
      sectionTitle: 'PBX Settings',
      addButton: 'Add',
      pendingTitle: 'Loading SIP settings...',
      pendingDescription: 'Preparing the SIP settings screen.',
      addressPlaceholder: '127.0.0.1',
      addressValidationMessage: 'Enter a valid IPv4 address.',
      addSuccess: 'Added a new SIP instance.',
      addModal: {
        title: 'Add PBX setting',
        nameLabel: 'Name',
        addressLabel: 'Address',
        portLabel: 'Port',
        transportLabel: 'Transport',
        registerIntervalLabel: 'Expires',
        cancelLabel: 'Cancel',
        confirmLabel: 'Save',
      },
      editModal: {
        title: 'Edit PBX setting',
      },
      removeConfirm: 'Delete "{name}" instance?',
      unnamedInstance: 'Unnamed SIP',
      removeSuccess: 'Deleted the SIP instance.',
      emptyState: 'There are no SIP instances yet. Start with the "Add" button in the top right.',
      deleteLabel: 'Delete SIP instance',
      deleteTitle: 'Delete',
    },
    sipInstanceProperties: {
      basicInfoTitle: 'DN Settings',
      registerAuthLabel: 'Use authentication',
      localEndpointTitle: 'Port Settings',
      localEndpointModeLabel: 'Assignment mode',
      autoLocalEndpointLabel: 'Auto',
      manualLocalEndpointLabel: 'Manual',
      localPortLabel: 'Port',
      connectionTitle: 'PBX Settings',
      sipSettingsLabel: 'PBX Settings',
      sipSettingsPlaceholder: 'Select SIP settings...',
      noSipInstanceHint: 'Add SIP settings first in Settings to connect this SIP DEVICE.',
      codecsTitle: 'Codec Priority',
    },
  },
  ko: {
    settingsLayout: {
      title: '설정',
      tabs: {
        general: 'General',
        sip: 'SIP',
      },
      titles: {
        general: 'General',
        sip: 'SIP 설정',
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
      updates: {
        title: '앱 업데이트',
        description: '업데이트 매니페스트 URL을 저장하고 현재 앱 버전과 비교합니다.',
        placeholder: 'https://updates.example.com/teleflow/update.json',
        inputLabel: '업데이트 매니페스트 URL',
        save: '저장',
        check: '확인',
        saveSuccess: '업데이트 매니페스트 URL을 저장했습니다.',
        appVersion: '앱',
        platform: '플랫폼',
        status: '상태',
        statusIdle: '아직 업데이트를 확인하지 않았습니다.',
        statusCurrent: '최신 버전입니다.',
        statusAvailable: '{version} 버전을 사용할 수 있습니다.',
        statusError: '업데이트 확인에 실패했습니다.',
      },
    },
    settingsSip: {
      sectionTitle: 'PBX 설정',
      addButton: '추가',
      pendingTitle: 'SIP 설정을 불러오는 중...',
      pendingDescription: 'SIP 설정 화면을 준비하고 있습니다.',
      addressPlaceholder: '127.0.0.1',
      addressValidationMessage: '유효한 IPv4 주소를 입력해 주세요.',
      addSuccess: '새 SIP 인스턴스를 추가했습니다.',
      addModal: {
        title: 'PBX 설정 추가',
        nameLabel: '이름',
        addressLabel: '주소',
        portLabel: '포트',
        transportLabel: '전송',
        registerIntervalLabel: 'Expires',
        cancelLabel: '취소',
        confirmLabel: '저장',
      },
      editModal: {
        title: 'PBX 설정 수정',
      },
      removeConfirm: '"{name}" 인스턴스를 삭제할까요?',
      unnamedInstance: '이름 없는 SIP',
      removeSuccess: 'SIP 인스턴스를 삭제했습니다.',
      emptyState: '아직 등록된 SIP 인스턴스가 없습니다. 오른쪽 상단의 "추가" 버튼으로 시작해 보세요.',
      deleteLabel: 'SIP 인스턴스 삭제',
      deleteTitle: '삭제',
    },
    sipInstanceProperties: {
      basicInfoTitle: 'DN 설정',
      registerAuthLabel: '인증 사용',
      localEndpointTitle: '포트 설정',
      localEndpointModeLabel: '할당 방식',
      autoLocalEndpointLabel: '자동',
      manualLocalEndpointLabel: '수동',
      localPortLabel: '포트',
      connectionTitle: 'PBX 설정',
      sipSettingsLabel: 'PBX 설정',
      sipSettingsPlaceholder: 'SIP 설정을 선택해 주세요.',
      noSipInstanceHint: 'Settings에서 SIP 설정을 먼저 추가한 뒤 이 SIP DEVICE에 연결해 주세요.',
      codecsTitle: '코덱 우선순위',
    },
  },
} satisfies Record<AppLocale, {
  settingsLayout: {
    title: string;
    tabs: Record<'general' | 'sip', string>;
    titles: Record<'general' | 'sip', string>;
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
    updates: {
      title: string;
      description: string;
      placeholder: string;
      inputLabel: string;
      save: string;
      check: string;
      saveSuccess: string;
      appVersion: string;
      platform: string;
      status: string;
      statusIdle: string;
      statusCurrent: string;
      statusAvailable: string;
      statusError: string;
    };
  };
  settingsSip: {
    sectionTitle: string;
    addButton: string;
    pendingTitle: string;
    pendingDescription: string;
    addressPlaceholder: string;
    addressValidationMessage: string;
    addSuccess: string;
    addModal: {
      title: string;
      nameLabel: string;
      addressLabel: string;
      portLabel: string;
      transportLabel: string;
      registerIntervalLabel: string;
      cancelLabel: string;
      confirmLabel: string;
    };
    editModal: {
      title: string;
    };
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
    localEndpointTitle: string;
    localEndpointModeLabel: string;
    autoLocalEndpointLabel: string;
    manualLocalEndpointLabel: string;
    localPortLabel: string;
    connectionTitle: string;
    sipSettingsLabel: string;
    sipSettingsPlaceholder: string;
    noSipInstanceHint: string;
    codecsTitle: string;
  };
}>;

export function getTranslations(locale: AppLocale) {
  return translations[locale];
}
