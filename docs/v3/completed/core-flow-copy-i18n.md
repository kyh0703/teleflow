# Core Flow Copy I18n

## Goal
- Core flow UX의 user-facing copy를 i18n 메시지로 이동해 선택 locale에 따라 `/flow` 홈, scenario tree, builder toolbar, palette section, console tab copy가 일관되게 표시되게 한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-05-04-v3-core-flow-copy-i18n.md
- frontend/src/lib/i18n/messages.ts
- frontend/src/routes/flow.index.tsx
- frontend/src/routes/flow.notices.tsx
- frontend/src/features/scenario/components/scenario-tree.tsx
- frontend/src/features/scenario/builder/components/canvas-toolbar.tsx
- frontend/src/features/scenario/builder/components/node-palette.tsx
- frontend/src/layouts/flow-console-panel.tsx
- frontend/src/layouts/app-sidebar.tsx

## Workspace
- Branch: fix/v3-core-flow-copy-i18n
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: flow workspace 핵심 copy를 i18n 메시지로 이동하고 한국어/영어 locale에서 주요 CTA/상태문구가 선택 언어를 따르게 한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/lib/i18n/messages.ts
  - frontend/src/routes/flow.index.tsx
  - frontend/src/routes/flow.notices.tsx
  - frontend/src/features/scenario/components/scenario-tree.tsx
  - frontend/src/features/scenario/builder/components/canvas-toolbar.tsx
  - frontend/src/features/scenario/builder/components/node-palette.tsx
  - frontend/src/layouts/flow-console-panel.tsx
  - frontend/src/layouts/app-sidebar.tsx
  - frontend/src/routes/-flow.index.test.tsx
  - frontend/src/routes/-flow.notices.test.tsx
  - frontend/src/features/scenario/components/scenario-tree.test.tsx
  - frontend/src/features/scenario/builder/components/canvas-toolbar.test.tsx
  - frontend/src/layouts/flow-console-panel.test.tsx
  - frontend/src/layouts/app-sidebar.test.tsx
  - frontend/src/layouts/app-sidebar-guard.test.tsx
  - frontend/src/layouts/flow-layout.test.tsx
  - frontend/src/layouts/settings-layout.test.tsx
- Read Context:
  - docs/v3/designs/2026-05-04-v3-core-flow-copy-i18n.md
  - frontend/src/lib/i18n/provider.tsx
  - frontend/src/features/settings/store/app-settings-store.ts
  - frontend/src/routes/settings.general.tsx
- Checks:
  - `npm --prefix frontend exec vitest run -- --root frontend src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx src/routes/-flow.index.test.tsx src/routes/-flow.notices.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/components/node-palette.test.tsx src/layouts/flow-console-panel.test.tsx src/layouts/flow-layout.test.tsx src/layouts/settings-layout.test.tsx`
  - `npm --prefix frontend exec vitest run -- --root frontend`
  - `npm --prefix frontend run build`
  - manual: 한국어/영어 locale에서 `/flow`, `/flow/:id`, console open 상태의 주요 CTA와 상태문구가 선택 언어를 따르는지 확인한다.
- Parallel-safe: no

## Notes
- Command/Event names, SIP/PBX/DN/CPS/MAX_CALL/CONCURRENCY_CALL 같은 domain/technical labels는 번역 대상에서 제외한다.
- 외부 공지 feed 실제 연동과 전체 앱 완전 i18n화는 이 plan 범위 밖이다.
