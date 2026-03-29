---
feature: main-wails-dev-build-fix
status: plan_ready
created_at: 2026-03-29T21:18:17+09:00
---

# Main Wails Dev Build Fix

## Goal

- `main` 브랜치에서 `wails dev`가 다시 frontend compile 단계를 통과하도록 복구한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`
- Existing system facts:
  - `wails dev`는 현재 `frontend` build 단계에서 실패한다.
  - 실패 원인은 `canvas-toolbar.tsx`와 `canvas-toolbar.test.tsx`에 남아 있는 interaction mode 잔여 코드다.
  - 현재 `CanvasToolbarProps`에는 `mode`와 `onModeChange`가 없고 `use-flow-editor-controller`도 `FlowInteractionMode`를 export하지 않는다.
  - compile 로그에는 `GitBranch`, `Hand`, `mode`, `onModeChange` 참조와 테스트 prop mismatch가 함께 나타난다.
- User brief:
  - 메인 브랜치가 `wails dev`로 실행되지 않는다.
  - 재현 후 원인을 확인하고 복구해 달라.

## Plan Handoff

### Scope for Planning
- `wails dev` 실패를 재현하고 현재 compile blocker를 기준으로 범위를 고정한다.
- builder toolbar에서 제거된 interaction mode UI/타입 잔여물을 정리한다.
- 관련 toolbar/keybinding 테스트를 현재 단일 interaction 모델에 맞게 갱신한다.
- `frontend` build와 `wails dev` 초기 startup 경로가 다시 통과하는지 확인한다.

### Success Criteria
- `wails dev`가 frontend compile 단계에서 더 이상 TypeScript 에러로 중단되지 않는다.
- `canvas-toolbar.tsx`는 현재 props와 import만 사용한다.
- 관련 builder 테스트가 현재 toolbar API와 interaction model을 반영한다.
- `cd frontend && npm run build`가 통과한다.

### Non-Goals
- 새로운 builder UX 추가
- dependency upgrade 또는 lockfile 정리 작업
- Wails runtime/generated 파일 구조 변경

### Open Questions
- 없음. 현재 범위는 compile blocker 제거와 startup 복구로 닫는다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`
- `cd frontend && npm run build`
- `wails dev`
