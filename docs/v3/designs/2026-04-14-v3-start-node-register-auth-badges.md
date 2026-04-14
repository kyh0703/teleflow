---
feature: start-node-register-auth-badges
status: plan_ready
created_at: 2026-04-14T16:35:00+09:00
---

# Start Node Register Auth Badges

## Goal

- builder의 Start node에서 SIP registration 상태를 `Register On/Auth Off` 같은 토글 문구 대신, 활성화된 설정만 보이는 단순 badge(`Register`, `Auth`)로 표현하고 두 badge를 색으로 즉시 구분할 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/plans/sip-instance-start-node.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`는 Start node summary 영역에서 `Register On/Off`, `Auth On/Off` 문구를 직접 렌더링한다.
  - 현재 auth badge는 register가 켜져 있을 때만 보이지만, 비활성 상태도 `Auth Off`로 노출해 시각적 노이즈가 생긴다.
  - 공통 `Badge` 컴포넌트는 variant와 className 조합으로 색상 차별화를 줄 수 있고, 해당 node 컴포넌트에는 전용 테스트 파일이 이미 있다.
  - 저장 schema나 runtime contract는 badge copy 변경과 무관하다.
- User brief:
  - `Register On Auth Off 이렇게 하고 있는데 그냥 Badge로 Register설정되있으면 Register, Auth 켜져있으면 Auth이런식으로 표현했으면 좋겠어 그리고 색상도 좀 다르게 해줄래`

## Plan Handoff
### Scope for Planning
- Start node summary badge rendering을 활성 설정만 보여주는 방식으로 정리한다.
- `Register` badge와 `Auth` badge에 서로 다른 색상 스타일을 부여해 한눈에 구분되게 한다.
- node 렌더 테스트를 보강해 badge 텍스트와 조건부 표시 계약을 고정한다.

### Success Criteria
- register가 켜진 Start node는 `Register` badge만 표시하고 `Register On/Off` 문구는 더 이상 보이지 않는다.
- registerAuth가 켜진 경우에만 `Auth` badge가 추가로 표시되고, 꺼진 경우 `Auth Off` badge는 보이지 않는다.
- `Register`와 `Auth` badge는 서로 다른 색상 클래스를 사용한다.
- 관련 frontend 테스트와 build가 통과한다.

### Non-Goals
- register/auth 설정 저장 방식이나 backend parsing 변경
- Start node runtime header badge(`Registering`, `Registered`, `Register Failed`) 재설계
- properties panel 문구 또는 settings 화면 구조 변경
- 다른 node badge 색상 체계 전체 리디자인

### Open Questions
- 없음. 이 요청은 Start node 요약 badge 렌더링과 테스트 보강만으로 닫는 단일 frontend slice다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- `cd frontend && npm run build`
- `manual: builder Start node에서 register만 켜졌을 때 Register badge만 보이고, auth까지 켜지면 Auth badge가 다른 색으로 함께 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- Likely sequential dependencies:
  - badge copy와 visibility contract를 먼저 정한 뒤, 테스트 expectation을 그 계약에 맞춰 갱신하는 순서가 가장 안전하다.
