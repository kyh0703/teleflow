---
feature: performance-fields-stack
status: plan_ready
created_at: 2026-05-03T14:07:50+09:00
---

# Performance Fields Stack

## Goal

Start Pool properties의 Performance 섹션에서 `CPS`, `MAX_CALL`, `CONCURRENCY` 입력을 한 줄 3열 배치가 아니라 각각 한 줄씩 보이도록 변경한다.

## Context / Inputs
- Source docs:
  - `docs/v3/designs/2026-04-27-v3-start-pool-performance-execution.md`
- Existing system facts:
  - Start Pool properties는 `frontend/src/features/scenario/builder/components/properties/start-pool-properties.tsx`에서 렌더링한다.
  - 현재 Performance 섹션은 `grid grid-cols-3 gap-2`로 세 입력을 같은 행에 둔다.
  - 입력 모델과 실행 검증은 `cps`, `maxCall`, `concurrencyCall` 필드를 사용한다.
- Bug brief:
  - Performance 모드 설정에서 한 줄에 3개 입력이 모두 있어 보기 불편하다.
- Reproduction:
  - Flow builder에서 Start Pool/Number Pool 노드를 선택한다.
  - Properties 패널의 Performance 섹션을 확인한다.
  - `CPS`, `MAX_CALL`, `CONCURRENCY`가 같은 행에 표시된다.
- Expected vs Actual:
  - Expected: `CPS`, `MAX_CALL`, `CONCURRENCY`가 각각 독립된 행에 표시된다.
  - Actual: 세 입력이 한 행 3열로 압축되어 표시된다.
- Suspected Cause:
  - Performance controls wrapper가 `grid grid-cols-3 gap-2`를 사용한다.
- Regression Risk:
  - 낮음. 렌더링 layout class 변경만 필요하며 저장 필드와 backend execution contract는 유지한다.

## Plan Handoff
### Scope for Planning
- Start Pool properties Performance section layout만 조정한다.
- 각 control은 label + input 구조를 유지하고, control 간 vertical spacing을 기존 panel rhythm과 맞춘다.
- 필요하면 focused frontend test를 추가하거나 기존 coverage가 있으면 가벼운 DOM assertion으로 고정한다.

### Success Criteria
- Performance 섹션에서 세 입력이 각각 한 줄씩 세로로 표시된다.
- `CPS`, `MAX_CALL`, `CONCURRENCY` label과 input id/value/update behavior는 유지된다.
- Typecheck/test가 통과한다.

### Non-Goals
- Start Pool 실행 로직, validation limit, node card summary, backend parser는 변경하지 않는다.
- label copy 변경은 하지 않는다.
- PBX/SIP Pool 서버 설정은 변경하지 않는다.

### Open Questions
- 없음.

### Suggested Validation
- `npm --prefix frontend test -- start-pool-properties`
- 관련 test가 없으면 `npm --prefix frontend test -- validation` 또는 frontend test subset로 회귀 확인
- `npm --prefix frontend run typecheck`
- manual: Start Pool properties panel에서 Performance 입력이 3행으로 보이는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/properties/start-pool-properties.tsx`
  - optional nearby component test file if existing test pattern is present
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `internal/engine/**`
- Likely sequential dependencies:
  - Locate properties component, adjust layout, then run focused frontend validation.
