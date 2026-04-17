# Start Register Auth Label Copy

## Goal
- Start 속성 패널의 register auth 입력 라벨을 `아이디`, `패스워드`로 정리한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-17-v3-start-register-auth-label-copy.md`

## Workspace
- Branch: feat-v3-start-sip-panel-dn-pbx-copy-cleanup
- Base: main
- Isolation: unavailable in current environment
- Created by: manual add-feature fallback

## Task Graph
### Task T1
- Goal: register auth 입력 라벨 copy를 요청한 한국어 용어로 바꾼다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-17-v3-start-register-auth-label-copy.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: 새 라벨 기준으로 테스트 expectation을 갱신한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Parallel-safe: no

## Notes
- `planning`/`exec-plan` 커맨드가 현재 환경에 없어 수동 handoff로 대체했다.
- 최종 구현에서는 auth 입력 라벨을 `아이디`, `패스워드`로 바꾸고 관련 테스트 query를 갱신했다.
