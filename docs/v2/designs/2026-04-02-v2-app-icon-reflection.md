---
feature: app-icon-reflection
status: plan_ready
created_at: 2026-04-02T23:12:00+09:00
---

# App Icon Reflection

## Goal

- 사용자가 수정한 `build/appicon.png`가 브라우저 기반 개발 환경과 Wails 빌드 결과에서 일관되게 보이도록 반영 경로를 정리한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `build/appicon.png`는 수정됐지만 frontend는 favicon 링크가 없어서 이 파일을 직접 읽지 않는다.
  - Wails 공식 build flow는 `wails dev` / `wails build`에서 공통 build process를 수행하며, `build/appicon.png`를 build asset 생성 단계에서 사용한다.
  - repo의 `build/bin/sipflow.app/Contents/Resources/iconfile.icns`는 이미 다시 생성되고 있어 macOS app bundle 쪽 build 입력은 살아 있다.
  - `build/windows/icon.ico`는 기존 파일이 남아 있어 `appicon.png` 변경만으로 자동 재생성되지 않는다.
- User brief:
  - `appimage.png`를 바꿨는데 반영되지 않는다.
  - 실제로는 `build/appicon.png`가 수정돼 있고, 어디서 반영이 끊기는지 확인해 달라.

## Plan Handoff

### Scope for Planning

- 사용자가 이미 교체한 `build/appicon.png`를 feature branch/worktree에서도 기준 자산으로 유지한다.
- frontend build/dev 경로에서 `build/appicon.png`를 favicon으로 동기화한다.
- `frontend/index.html`에 favicon link를 추가해 브라우저/웹뷰 자산이 실제 아이콘 파일을 참조하게 만든다.
- 현재 리브랜딩 중인 title 변경과 충돌 없이 icon 반영 경로만 정리한다.

### Success Criteria

- `npm run dev` 또는 `npm run build` 전에 frontend가 `build/appicon.png`를 favicon 자산으로 동기화한다.
- `frontend/index.html`이 동기화된 favicon을 참조한다.
- `cd frontend && npm run build`가 통과한다.
- `wails build` 후 생성되는 app bundle icon 자산 경로와 frontend favicon 경로가 확인 가능하다.

### Non-Goals

- 앱 이름, bundle identifier, installer metadata 전면 재설계
- Windows `.ico` 생성 파이프라인 전체 재작성
- OS-level icon cache 무효화 자동화

### Open Questions

- 없음. 이번 범위에서는 repo 내부 반영 경로를 명시적으로 연결하는 데 집중한다.

### Suggested Validation

- `cd frontend && npm run build`
- `wails build -clean`
- `manual: build/bin/sipflow.app/Contents/Resources/iconfile.icns`와 `frontend/dist/favicon.png`가 최신 아이콘 기준으로 생성됐는지 확인

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/package.json`
  - `frontend/index.html`
  - `frontend/scripts/...`
  - generated favicon asset if needed
- Shared files to avoid touching in parallel:
  - `frontend/package.json`
  - `frontend/index.html`
- Likely sequential dependencies:
  - favicon sync script를 먼저 만들고, 그다음 html reference와 build 검증을 진행한다.
