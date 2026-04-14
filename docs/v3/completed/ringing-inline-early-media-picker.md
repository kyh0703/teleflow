# Ringing Inline Early Media Picker

## Goal
- `Ringing` command의 early media 파일 선택 UX를 node 내부로 옮기고, 우측 properties panel 중복 UI와 고정 `180 Ringing` summary를 제거한 상태로 검증 가능하게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-14-v3-ringing-inline-early-media-picker.md`
- `docs/v3/completed/ringing-command-and-alerted-event.md`

## Workspace
- Branch: feat/v3-ringing-inline-early-media-picker
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `Ringing` command를 inline editor 대상으로 승격하고 node 본문에서 WAV 선택/변경/해제 UI와 상태 표시를 처리한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/properties/play-audio-properties.tsx`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `docs/v3/designs/2026-04-14-v3-ringing-inline-early-media-picker.md`
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx
  - manual: Ringing node 자체에서 파일 선택/변경/해제가 가능하고, 파일이 없을 때 180 Ringing 텍스트가 보이지 않는지 확인
- Parallel-safe: no

### Task T2
- Goal: 우측 properties panel의 `Ringing` 전용 early media section을 제거하고 관련 테스트/build 기대값을 정리한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/ringing-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
  - 필요한 import 정리 대상 파일
- Read Context:
  - `docs/v3/designs/2026-04-14-v3-ringing-inline-early-media-picker.md`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/command-properties.test.tsx
  - cd frontend && npm run build
  - manual: Ringing 선택 시 properties panel에 파일 선택 버튼이 더 이상 나타나지 않는지 확인
- Parallel-safe: no

## Notes
- backend `filePath 없음 => 180`, `filePath 있음 => 183 + SDP` 계약은 그대로 유지한다.
- `RingingProperties`가 완전히 불필요해지면 삭제까지 포함해 정리한다.
