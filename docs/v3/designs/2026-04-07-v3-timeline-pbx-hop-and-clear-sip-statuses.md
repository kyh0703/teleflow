---
feature: timeline-pbx-hop-and-clear-sip-statuses
status: plan_ready
created_at: 2026-04-07T14:15:00+09:00
---

# Timeline PBX Hop And Clear SIP Statuses

## Goal

- execution timeline이 SIP instance끼리 직접 통신하는 P2P처럼 보이지 않도록 `발신 SIP - PBX - 수신 SIP` 흐름을 명확히 드러내고, SIP message label도 `INVITE`, `100 Trying`, `180 Ringing`, `200 OK`, `ACK`처럼 바로 읽히게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md`
- Existing system facts:
  - `frontend/src/features/execution/components/execution-timeline.tsx`는 현재 `sent`면 오른쪽, `received`면 왼쪽으로 보내는 단순 추측 로직을 사용해서 실제 SIP hop과 무관하게 P2P ladder처럼 보인다.
  - execution store payload에는 `instanceId`, `instanceLabel`, `sipMessage.direction`, `method`, `responseCode`, `callId`, `from`, `to`, `note`가 들어온다.
  - 현재 backend 계측에서는 `INVITE`, `BYE`, `REFER`, `NOTIFY`, 일부 `180`/`200` 계열은 보이지만 `100 Trying`이나 `ACK`는 항상 보장되지 않는다.
- User brief:
  - "이거 보면 P2P로 그려져서 보이는데 PBX도 가운데 껴서 보이게해줘"
  - "`100 Trying 180 Ringing 200 OK Ack` 이런식으로 명확하게 표시하면 좋겠어"

## Plan Handoff
### Scope for Planning
- execution timeline lane/model을 정리해서 SIP instance들 사이에 합성 `PBX` lane을 두고 메시지를 `instance <-> PBX` hop으로 렌더링한다.
- request/response label formatter를 추가해서 response는 가능한 경우 `180 Ringing`, `200 OK`처럼 reason phrase까지 보여 주고, request는 `INVITE`, `ACK`, `BYE`처럼 메서드 중심으로 보여 준다.
- 현재 payload에 실제로 없는 SIP 단계는 timeline이 억지로 생성하지 않고, 들어온 이벤트만 더 읽기 쉽게 표현한다.
- 관련 unit/component test를 갱신해서 PBX lane과 label formatting 회귀를 막는다.

### Success Criteria
- 다중 instance timeline에서 SIP instance header들 사이에 `PBX` lane이 추가되고, 메시지 화살표가 더 이상 SIP instance끼리 직접 오가는 것처럼 보이지 않는다.
- response payload가 있을 때 label이 숫자만 보이지 않고 `180 Ringing`, `200 OK`처럼 명확한 문구로 보인다.
- request payload가 `ACK`나 `INVITE` 같은 method를 갖고 있으면 해당 method가 그대로 표기된다.
- payload에 없는 `100 Trying`, `ACK`를 frontend가 추측 생성하지 않아서 실제 계측 범위를 넘는 오해를 만들지 않는다.

### Non-Goals
- SIP backend에서 새 message event를 추가 계측하는 작업
- execution log 전체 UI 개편
- PBX를 실제 설정 인스턴스나 네트워크 토폴로지와 1:1 매핑하는 모델링

### Open Questions
- 없음. 이번 slice는 timeline 렌더링과 label formatting에 한정한다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- manual: 두 SIP instance 간 호를 실행해 timeline이 `SIP - PBX - SIP` 구조로 보이고, response label이 `180 Ringing`, `200 OK` 형태로 보이는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Likely sequential dependencies:
  - lane model과 label formatter를 먼저 정한 뒤 테스트 기대값을 맞추는 순서가 안전하다.
