---
feature: core-flow-copy-i18n
status: plan_ready
created_at: 2026-05-04T11:30:14+09:00
---

# Core Flow Copy I18n

## Goal

Core flow UX에서 사용자가 자주 보는 홈, scenario tree modal/action/status, builder palette/toolbar, console tab copy가 선택 언어를 따르게 정리한다.

## Context / Inputs
- Source docs:
  - docs/STATE.md
  - docs/ROADMAP.md
  - docs/ARCHITECTURE.md
- Existing system facts:
  - `frontend/src/lib/i18n/messages.ts`는 settings와 일부 property copy만 관리한다.
  - `/flow` 홈, scenario tree, node palette, canvas toolbar, console panel에는 hard-coded English/Korean copy가 남아 있다.
  - 기본 locale은 `en`이고 사용자는 settings에서 `ko`를 선택할 수 있다.
- Bug brief:
  - P2 improvement: copy/i18n 일관화.
  - 홈/모달/버튼/상태문구가 선택 언어를 따르고 한국어 모드에서 주요 CTA 영어 혼재를 제거한다.
- Reproduction:
  - 앱을 열고 Settings > General > Language를 한국어로 바꾼다.
  - `/flow` 홈, scenario tree, scenario create/rename modal, builder toolbar, palette, console tab을 확인한다.
  - 일부 핵심 copy가 여전히 English로 남아 있거나 한국어/영어가 섞인다.
- Expected vs Actual:
  - Expected: 선택한 locale에 따라 핵심 flow copy가 일관되게 표시된다.
  - Actual: `Create Scenario`, `Scenario name`, `No scenarios yet`, `Design SIP dialogs...`, `SIP scenario builder`, `Run current scenario`, `Log`, `Timeline` 등 핵심 copy가 hard-coded로 남아 있다.
- Suspected Cause:
  - v3에서 settings i18n은 도입됐지만 flow workspace copy는 컴포넌트별 hard-coded 문자열로 남아 있다.
- Regression Risk:
  - 주요 위험은 테스트 fixture copy 변경과 accessibility label 변경에 따른 테스트 실패다.
  - command/event domain terms는 의도적으로 영문 label을 유지해야 하며, 사용자 안내/CTA/상태문구만 locale화한다.

## Plan Handoff
### Scope for Planning
- `frontend/src/lib/i18n/messages.ts`에 flow home, scenario tree, builder toolbar, palette section, console tab copy를 추가한다.
- 핵심 flow 컴포넌트가 `useI18n()`을 통해 선택 locale copy를 사용하게 변경한다.
- 기존 domain terms는 유지한다.
  - Command/Event names: `MakeCall`, `Answer`, `Incoming`, `Timeout` 등.
  - Technical labels: `DN`, `PBX`, `SIP`, `CPS`, `MAX_CALL`, `CONCURRENCY_CALL`.
- 테스트에서 hard-coded copy 기대값을 새 locale-aware copy 기준으로 업데이트한다.

### Success Criteria
- 한국어 locale에서 `/flow` 홈, scenario tree empty/loading/create/rename/delete/run labels, builder save/run labels, console tab labels이 한국어로 표시된다.
- 영어 locale에서 동일 화면 copy가 기존 의미를 유지하는 자연스러운 영어로 표시된다.
- command/event/palette item domain labels는 불필요하게 번역하지 않는다.
- 관련 unit/component tests가 통과한다.

### Non-Goals
- 외부 공지 feed 실제 연동은 하지 않는다.
- 전체 앱의 모든 문자열을 완전 i18n화하지 않는다.
- README/docs 번역은 하지 않는다.
- Wails native window title이나 manifest는 변경하지 않는다.

### Open Questions
- 없음. 핵심 flow UX의 hard-coded user-facing copy를 1차 범위로 제한한다.

### Suggested Validation
- `npm --prefix frontend exec vitest run -- --root frontend src/routes/-flow.index.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/layouts/flow-console-panel.test.tsx`
- `npm --prefix frontend exec vitest run -- --root frontend`
- `npm --prefix frontend run build`
- manual: 한국어/영어 locale에서 `/flow`, `/flow/:id`, console open 상태의 주요 CTA와 상태문구가 선택 언어를 따르는지 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - i18n message schema and copy: `frontend/src/lib/i18n/messages.ts`
  - flow workspace components: `frontend/src/routes/flow.index.tsx`, `frontend/src/routes/flow.notices.tsx`, `frontend/src/features/scenario/components/scenario-tree.tsx`, `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`, `frontend/src/layouts/flow-console-panel.tsx`, `frontend/src/layouts/app-sidebar.tsx`, `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - tests: matching `*.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/lib/i18n/messages.ts`
  - component tests that assert shared copy
- Likely sequential dependencies:
  - Add i18n keys first, then update components, then update tests.
