# SIP Instance Register Auth

## Goal
- SIP Instance의 REGISTER 설정에 Digest 인증 토글과 credential 입력을 추가하고, scenario 저장 모델부터 backend REGISTER 재시도까지 한 흐름으로 연결된 vertical slice를 구현 가능한 작업 단위로 정의한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-01-v2-sip-instance-register-auth.md`
- https://blog.naver.com/cache798/130026849408

## Workspace
- Branch: feat/v2-sip-instance-register-auth
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: SIP Instance 노드 데이터 모델과 properties UI에 register auth 필드를 추가하고 저장/복원 경로를 맞춘다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: backend scenario parse와 REGISTER transaction 옵션에 auth 필드를 연결해 Digest 재REGISTER가 credential을 사용하도록 만든다.
- Depends on:
  - T1
- Write Scope:
  - `internal/engine/graph.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
- Read Context:
  - `internal/engine/engine.go`
  - `docs/v2/designs/2026-04-01-v2-sip-instance-register-auth.md`
- Checks:
  - `go test ./internal/engine/...`
- Parallel-safe: no

### Task T3
- Goal: end-to-end 저장/실행 관점에서 회귀를 확인하고, auth enabled/disabled 두 경로가 모두 유지되는지 검증한다.
- Depends on:
  - T2
- Write Scope:
  - `internal/engine/integration_test.go`
  - 필요 시 관련 frontend test fixture
- Read Context:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `internal/engine/register_test.go`
- Checks:
  - `go test ./internal/engine/...`
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
  - `manual: /flow에서 SIP Instance 저장 후 재로드 시 인증 토글/ID/PWD가 유지되는지 확인`
  - `manual: 인증 비활성 REGISTER 시 기존 동작 유지, 인증 활성 REGISTER 시 401 challenge 이후 200 OK까지 이어지는지 확인`
- Parallel-safe: no

## Notes
- 외부 문서 검토 기준, 이번 구현은 Basic auth가 아니라 Digest challenge-response 흐름을 대상으로 한다.
- `ID` 빈값 처리 정책은 구현 시작 전에 plan 기준으로 하나로 고정해야 한다. 기본값 fallback을 두지 않으면 validation 추가가 필요하고, DN fallback을 택하면 UI 설명이 필요하다.
