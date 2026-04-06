---
feature: windows-app-icon-refresh
status: plan_ready
created_at: 2026-04-06T09:35:00+09:00
---

# Windows App Icon Refresh

## Goal

- `build/appicon.png` 변경이 Windows Wails 빌드 산출물 아이콘에도 반영되도록 `build/windows/icon.ico` 재생성 경로를 복구한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-02-v2-app-icon-reflection.md`
- Existing system facts:
  - `build/appicon.png`, `frontend/public/favicon.png`, `frontend/dist/favicon.png`는 동일 해시다.
  - 현재 반영 누락 지점은 `build/windows/icon.ico`이며, 이 파일은 `build/appicon.png`보다 오래됐다.
  - Wails v2 build flow는 Windows에서 `build/windows/icon.ico`가 없을 때 `build/appicon.png` 기준으로 새 아이콘을 생성한다.
- User brief:
  - `build/appicon.png`를 바꿨는데 Windows 앱 아이콘에서 보이지 않는다.
  - 기존 `icon.ico`를 지우고 다시 빌드해서 반영되게 해 달라.

## Plan Handoff
### Scope for Planning
- 전용 worktree에서 `build/windows/icon.ico`를 제거한다.
- `wails build -clean`을 실행해 Windows 아이콘 자산이 `build/appicon.png` 기준으로 다시 생성되는지 확인한다.
- 새 `icon.ico`와 빌드 산출물의 타임스탬프/존재 여부를 검증한다.

### Success Criteria
- worktree 기준 `build/windows/icon.ico`가 삭제 후 재생성된다.
- `wails build -clean`이 성공한다.
- 재생성된 `build/windows/icon.ico`의 수정 시각이 현재 작업 시각 이후로 갱신된다.

### Non-Goals
- macOS/Linux 아이콘 경로 변경
- 앱 내부 브랜드 이미지 교체
- Windows 아이콘 캐시 무효화 자동화

### Open Questions
- 없음

### Suggested Validation
- `Test-Path build\\windows\\icon.ico`
- `wails build -clean`
- `Get-Item build\\windows\\icon.ico | Select-Object Length, LastWriteTime`

### Parallelization Hints
- Candidate write boundaries:
  - `build/windows/icon.ico`
  - `build/bin/**`
- Shared files to avoid touching in parallel:
  - `build/windows/icon.ico`
  - `build/bin/**`
- Likely sequential dependencies:
  - 기존 `icon.ico` 제거 후에만 `wails build -clean` 검증을 실행한다.
