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
    flowHome: {
      noticesTitle: 'Notices',
      noticesPreviewBadge: 'Preview',
      noticesSubtitle: 'Notices and release updates',
      viewAllNotices: 'View all',
      noticesFullTitle: 'All notices',
      backToFlow: 'Flow',
      heroEyebrow: 'SIP scenario builder',
      heroTitle: 'Design SIP dialogs with less visual noise.',
      heroDescription: 'Select or create a scenario from the left rail to open the editor, then run and inspect the message flow from the same workspace.',
      tags: {
        scenario: 'Scenario',
        builder: 'Builder',
        timeline: 'Timeline',
      },
      illustration: {
        start: 'Start',
        run: 'Run',
        trace: 'Trace',
      },
      noticeItems: [
        {
          category: 'Notice',
          date: 'Coming soon',
          title: 'External notice feed',
          summary: 'Latest operational notices will appear here when the feed is connected.',
        },
        {
          category: 'Update',
          date: 'Coming soon',
          title: 'Release notes',
          summary: 'New version announcements and changes will be available from the home workspace.',
        },
        {
          category: 'Notice',
          date: 'Coming soon',
          title: 'All notices',
          summary: 'A full notices page for notices and updates is being prepared.',
        },
        {
          category: 'Update',
          date: 'Coming soon',
          title: 'Workspace improvements',
          summary: 'Changes that affect scenario workflows will be surfaced in this area.',
        },
      ],
    },
    scenarioTree: {
      createLabel: 'New Scenario',
      sortLabel: 'Sort scenarios',
      sortTitle: 'Sort scenarios ({mode})',
      loading: 'Loading...',
      emptyState: 'No scenarios yet',
      currentScenario: 'Current scenario',
      saveStatus: 'Save status: {status}',
      saveStatuses: {
        modified: 'unsaved changes',
        saving: 'saving',
        saved: 'saved',
      },
      sortOptions: {
        nameAsc: 'Name (A-Z)',
        nameDesc: 'Name (Z-A)',
        updatedDesc: 'Updated (Newest)',
        updatedAsc: 'Updated (Oldest)',
        createdDesc: 'Created (Newest)',
        createdAsc: 'Created (Oldest)',
      },
      createModal: {
        title: 'Create Scenario',
        description: 'Enter a scenario name.',
        placeholder: 'Scenario name',
        confirmLabel: 'Create',
      },
      renameModal: {
        title: 'Rename Scenario',
        description: 'Update the scenario name.',
        confirmLabel: 'Rename',
      },
      deleteConfirm: 'Delete "{name}" scenario?\nThis action cannot be undone.',
      actions: {
        run: 'Run scenario',
        stop: 'Stop scenario',
        rename: 'Rename',
        delete: 'Delete',
      },
      errors: {
        createFailed: 'Failed to create scenario: {error}',
        loadFailed: 'Failed to load scenario: {error}',
        renameFailed: 'Failed to rename scenario: {error}',
        deleteFailed: 'Failed to delete scenario: {error}',
        runFailed: 'Failed to run scenario: {error}',
        stopFailed: 'Failed to stop scenario: {error}',
        requiredFieldsMissing: 'Required fields missing',
      },
    },
    nodePalette: {
      sections: {
        instances: 'Instances',
        commands: 'Commands',
        events: 'Events',
      },
    },
    canvasToolbar: {
      saveLabel: 'Save scenario',
      runLabel: 'Run current scenario',
      stopLabel: 'Stop current scenario',
      saveTitle: 'Save scenario (Ctrl+S) • {status}',
      saveStatuses: {
        modified: 'unsaved changes',
        saving: 'saving',
        saved: 'saved',
      },
    },
    flowConsole: {
      tabs: {
        log: 'Log',
        timeline: 'Timeline',
      },
    },
    flowEditor: {
      noScenarioSelected: 'No scenario selected. Create or select a scenario first.',
      createOrSelectScenarioFirst: 'Create or select a scenario first',
      saveSuccess: 'Scenario saved successfully',
      unableToSaveBeforeLeave: 'Unable to save the current scenario before leaving the editor.',
      errors: {
        saveFailed: 'Failed to save scenario: {error}',
        stopFailed: 'Failed to stop scenario: {error}',
        startFailed: 'Failed to start scenario: {error}',
        saveCurrentFailed: 'Failed to save current scenario: {error}',
      },
      validation: {
        passedTitle: 'Validation passed',
        passedDescription: 'Scenario is valid and ready to execute',
        cycleTitle: 'Cycle detected',
        cycleDescriptionOne: '1 node is part of a cycle',
        cycleDescriptionMany: '{count} nodes are part of a cycle',
        isolatedTitle: 'Isolated nodes',
        isolatedDescriptionOne: '1 node is not connected to a {startSource}',
        isolatedDescriptionMany: '{count} nodes are not connected to a {startSource}',
        instanceAssignmentTitle: 'Missing {startSource} assignment',
        instanceAssignmentDescriptionOne: '1 node needs to be assigned to a {startSource}',
        instanceAssignmentDescriptionMany: '{count} nodes need to be assigned to a {startSource}',
        requiredFieldsTitle: 'Required fields missing',
        requiredFieldsMultiple: '{count} nodes have missing required fields. First: {firstMessage}',
      },
    },
    appSidebar: {
      home: 'TeleFlow Home',
      tree: 'Tree',
      components: 'Components',
      console: 'Console',
      settings: 'Settings',
      navigateFailed: 'Failed to navigate: {error}',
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
      noSipInstanceHint: 'Add SIP settings first in Settings to connect this SIP.',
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
    flowHome: {
      noticesTitle: '공지사항',
      noticesPreviewBadge: '미리보기',
      noticesSubtitle: '공지 및 릴리즈 소식',
      viewAllNotices: '전체 보기',
      noticesFullTitle: '공지사항 전체보기',
      backToFlow: '플로우',
      heroEyebrow: 'SIP 시나리오 빌더',
      heroTitle: 'SIP 통화 흐름을 더 명확하게 설계하세요.',
      heroDescription: '왼쪽 목록에서 시나리오를 선택하거나 새로 만든 뒤, 같은 작업공간에서 실행하고 메시지 흐름을 확인하세요.',
      tags: {
        scenario: '시나리오',
        builder: '빌더',
        timeline: '타임라인',
      },
      illustration: {
        start: '시작',
        run: '실행',
        trace: '추적',
      },
      noticeItems: [
        {
          category: '공지',
          date: '준비 중',
          title: '외부 공지 피드',
          summary: '운영 공지가 연결되면 최신 안내가 이 위치에 표시됩니다.',
        },
        {
          category: '업데이트',
          date: '준비 중',
          title: '릴리즈 노트',
          summary: '새 버전 안내와 변경 사항을 홈에서 바로 확인할 수 있습니다.',
        },
        {
          category: '공지',
          date: '준비 중',
          title: '공지사항 전체보기',
          summary: '공지와 업데이트를 한 화면에서 확인하는 전체보기 페이지가 준비됩니다.',
        },
        {
          category: '업데이트',
          date: '준비 중',
          title: '워크스페이스 개선',
          summary: '시나리오 작업 흐름에 영향을 주는 변경 사항을 이 영역에서 안내합니다.',
        },
      ],
    },
    scenarioTree: {
      createLabel: '새 시나리오',
      sortLabel: '시나리오 정렬',
      sortTitle: '시나리오 정렬 ({mode})',
      loading: '불러오는 중...',
      emptyState: '아직 시나리오가 없습니다',
      currentScenario: '현재 시나리오',
      saveStatus: '저장 상태: {status}',
      saveStatuses: {
        modified: '저장되지 않은 변경',
        saving: '저장 중',
        saved: '저장됨',
      },
      sortOptions: {
        nameAsc: '이름 (가나다순)',
        nameDesc: '이름 (역순)',
        updatedDesc: '수정일 (최신순)',
        updatedAsc: '수정일 (오래된순)',
        createdDesc: '생성일 (최신순)',
        createdAsc: '생성일 (오래된순)',
      },
      createModal: {
        title: '시나리오 생성',
        description: '새 시나리오 이름을 입력하세요.',
        placeholder: '시나리오 이름',
        confirmLabel: '생성',
      },
      renameModal: {
        title: '시나리오 이름 변경',
        description: '시나리오 이름을 수정하세요.',
        confirmLabel: '변경',
      },
      deleteConfirm: '"{name}" 시나리오를 삭제할까요?\n이 작업은 되돌릴 수 없습니다.',
      actions: {
        run: '시나리오 실행',
        stop: '시나리오 중지',
        rename: '이름 변경',
        delete: '삭제',
      },
      errors: {
        createFailed: '시나리오 생성 실패: {error}',
        loadFailed: '시나리오 불러오기 실패: {error}',
        renameFailed: '시나리오 이름 변경 실패: {error}',
        deleteFailed: '시나리오 삭제 실패: {error}',
        runFailed: '시나리오 실행 실패: {error}',
        stopFailed: '시나리오 중지 실패: {error}',
        requiredFieldsMissing: '필수 입력값이 없습니다',
      },
    },
    nodePalette: {
      sections: {
        instances: '인스턴스',
        commands: '명령',
        events: '이벤트',
      },
    },
    canvasToolbar: {
      saveLabel: '시나리오 저장',
      runLabel: '현재 시나리오 실행',
      stopLabel: '현재 시나리오 중지',
      saveTitle: '시나리오 저장 (Ctrl+S) • {status}',
      saveStatuses: {
        modified: '저장되지 않은 변경',
        saving: '저장 중',
        saved: '저장됨',
      },
    },
    flowConsole: {
      tabs: {
        log: '로그',
        timeline: '타임라인',
      },
    },
    flowEditor: {
      noScenarioSelected: '선택된 시나리오가 없습니다. 먼저 시나리오를 만들거나 선택해 주세요.',
      createOrSelectScenarioFirst: '먼저 시나리오를 만들거나 선택해 주세요',
      saveSuccess: '시나리오를 저장했습니다',
      unableToSaveBeforeLeave: '편집기를 나가기 전에 현재 시나리오를 저장할 수 없습니다.',
      errors: {
        saveFailed: '시나리오 저장 실패: {error}',
        stopFailed: '시나리오 중지 실패: {error}',
        startFailed: '시나리오 시작 실패: {error}',
        saveCurrentFailed: '현재 시나리오 저장 실패: {error}',
      },
      validation: {
        passedTitle: '검증 통과',
        passedDescription: '시나리오를 실행할 수 있습니다',
        cycleTitle: '순환 연결 감지',
        cycleDescriptionOne: '노드 1개가 순환 연결에 포함되어 있습니다',
        cycleDescriptionMany: '노드 {count}개가 순환 연결에 포함되어 있습니다',
        isolatedTitle: '연결되지 않은 노드',
        isolatedDescriptionOne: '노드 1개가 {startSource}에 연결되어 있지 않습니다',
        isolatedDescriptionMany: '노드 {count}개가 {startSource}에 연결되어 있지 않습니다',
        instanceAssignmentTitle: '{startSource} 할당 누락',
        instanceAssignmentDescriptionOne: '노드 1개에 {startSource} 할당이 필요합니다',
        instanceAssignmentDescriptionMany: '노드 {count}개에 {startSource} 할당이 필요합니다',
        requiredFieldsTitle: '필수 입력값이 없습니다',
        requiredFieldsMultiple: '노드 {count}개에 필수 입력값이 없습니다. 첫 항목: {firstMessage}',
      },
    },
    appSidebar: {
      home: 'TeleFlow 홈',
      tree: '시나리오 목록',
      components: '컴포넌트',
      console: '콘솔',
      settings: '설정',
      navigateFailed: '화면 이동 실패: {error}',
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
      noSipInstanceHint: 'Settings에서 SIP 설정을 먼저 추가한 뒤 이 SIP에 연결해 주세요.',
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
  flowHome: {
    noticesTitle: string;
    noticesPreviewBadge: string;
    noticesSubtitle: string;
    viewAllNotices: string;
    noticesFullTitle: string;
    backToFlow: string;
    heroEyebrow: string;
    heroTitle: string;
    heroDescription: string;
    tags: Record<'scenario' | 'builder' | 'timeline', string>;
    illustration: Record<'start' | 'run' | 'trace', string>;
    noticeItems: Array<{
      category: string;
      date: string;
      title: string;
      summary: string;
    }>;
  };
  scenarioTree: {
    createLabel: string;
    sortLabel: string;
    sortTitle: string;
    loading: string;
    emptyState: string;
    currentScenario: string;
    saveStatus: string;
    saveStatuses: Record<'modified' | 'saving' | 'saved', string>;
    sortOptions: Record<'nameAsc' | 'nameDesc' | 'updatedDesc' | 'updatedAsc' | 'createdDesc' | 'createdAsc', string>;
    createModal: {
      title: string;
      description: string;
      placeholder: string;
      confirmLabel: string;
    };
    renameModal: {
      title: string;
      description: string;
      confirmLabel: string;
    };
    deleteConfirm: string;
    actions: Record<'run' | 'stop' | 'rename' | 'delete', string>;
    errors: Record<'createFailed' | 'loadFailed' | 'renameFailed' | 'deleteFailed' | 'runFailed' | 'stopFailed' | 'requiredFieldsMissing', string>;
  };
  nodePalette: {
    sections: Record<'instances' | 'commands' | 'events', string>;
  };
  canvasToolbar: {
    saveLabel: string;
    runLabel: string;
    stopLabel: string;
    saveTitle: string;
    saveStatuses: Record<'modified' | 'saving' | 'saved', string>;
  };
  flowConsole: {
    tabs: Record<'log' | 'timeline', string>;
  };
  flowEditor: {
    noScenarioSelected: string;
    createOrSelectScenarioFirst: string;
    saveSuccess: string;
    unableToSaveBeforeLeave: string;
    errors: Record<'saveFailed' | 'stopFailed' | 'startFailed' | 'saveCurrentFailed', string>;
    validation: {
      passedTitle: string;
      passedDescription: string;
      cycleTitle: string;
      cycleDescriptionOne: string;
      cycleDescriptionMany: string;
      isolatedTitle: string;
      isolatedDescriptionOne: string;
      isolatedDescriptionMany: string;
      instanceAssignmentTitle: string;
      instanceAssignmentDescriptionOne: string;
      instanceAssignmentDescriptionMany: string;
      requiredFieldsTitle: string;
      requiredFieldsMultiple: string;
    };
  };
  appSidebar: {
    home: string;
    tree: string;
    components: string;
    console: string;
    settings: string;
    navigateFailed: string;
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

export function formatMessage(template: string, values: Record<string, string | number>) {
  return Object.entries(values).reduce(
    (message, [key, value]) => message.replaceAll(`{${key}}`, String(value)),
    template
  );
}
