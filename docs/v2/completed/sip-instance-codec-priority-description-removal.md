# SIP Instance Codec Priority Description Removal

## Goal
- SIP Instance 프로퍼티 패널의 코덱 우선순위 섹션에서 중복 설명 문구를 제거하고 렌더 결과를 테스트로 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-01-v2-sip-instance-codec-priority-description-removal.md`

## Workspace
- Branch: feat/v2-sip-instance-codec-priority-description-removal
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: SIP Instance codec priority section에서 불필요한 보조 문구를 제거하고 이를 검증하는 컴포넌트 테스트를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/properties/codec-list-item.tsx`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Parallel-safe: no

## Notes
- 사용자 요청은 UI 문구 정리다. 코덱 목록 구조나 재정렬 동작 자체는 변경하지 않는다.
