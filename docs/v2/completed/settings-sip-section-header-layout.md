# Settings SIP Section Header Layout

## Goal
- `/settings/sip`에서 상단 제목을 `SIP Settings`로 바꾸고, PBX 리스트 위에 `PBX 설정` 헤더를 추가 버튼과 같은 행에 배치해 더 명확한 섹션 구조를 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-02-v2-settings-sip-section-header-layout.md`

## Workspace
- Branch: feat/v2-settings-sip-section-header-layout
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: settings SIP 상단 제목과 PBX 섹션 헤더 레이아웃을 요청한 형태로 조정하고 필요한 컴포넌트 테스트를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/layouts/settings-layout.tsx`
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/features/settings/components/settings-panel.test.tsx`
- Read Context:
  - `frontend/src/routes/settings.sip.tsx`
  - `frontend/src/layouts/settings-layout.test.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/settings/components/settings-panel.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /settings/sip 에서 상단 제목이 SIP Settings로 표시되는지 확인`
  - `manual: PBX 설정 헤더가 추가 버튼과 같은 줄에서 좌우 균형 있게 보이는지 확인`
- Parallel-safe: no

## Notes
- root workspace에서는 문서 handoff까지만 만들고, 실제 코드 수정은 linked worktree에서만 진행한다.
