---
feature: start-local-port-only
status: plan_ready
created_at: 2026-04-29T10:27:00+09:00
---

# Start Local Port Only

## Goal

Start Properties에서 수동 로컬 엔드포인트 설정은 로컬 IP를 입력받지 않고 포트만 지정하게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `SipInstanceProperties`는 `useCustomLocalEndpoint`가 켜지면 현재 `localIp`와 `localPort`를 모두 표시한다.
  - `messages.sipInstanceProperties`는 Start Properties copy를 i18n으로 공급한다.
  - validation과 engine parser는 이미 `localPort` 유효성을 핵심으로 검증한다.
- Bug brief:
  - Start의 로컬 설정에서 IP는 NAT 설정 등 별도 영역으로 나중에 분리할 예정이므로 현재 UI에서는 포트만 입력하게 해야 한다.
  - copy는 `Local Port`가 아니라 i18n을 적용한 `Port`/`포트`를 써야 한다.
- Reproduction:
  - Start node를 선택하고 Properties에서 로컬 포트 설정의 수동 할당을 켠다.
  - 현재 UI가 `Local IP`와 `Local Port` 두 입력을 함께 보여준다.
- Expected vs Actual:
  - Expected: 수동 할당을 켜면 포트 입력 하나만 표시되고 라벨은 i18n copy인 `Port`/`포트`다.
  - Actual: 로컬 IP 입력이 같이 표시되고 포트 라벨은 하드코딩된 `Local Port`다.
- Suspected Cause:
  - 이전 변경에서 `Custom local endpoint` UI를 섹션 분리만 했고 입력 필드 구조와 hardcoded label을 그대로 유지했다.
- Regression Risk:
  - 기존 저장 데이터에 `localIp`가 남아 있을 수 있으므로 UI에서 숨기되 저장/실행 호환성은 깨지지 않아야 한다.
  - 수동 할당을 끌 때 기존처럼 `localIp`와 `localPort`를 함께 비우는 동작은 유지 가능하다.

## Plan Handoff
### Scope for Planning
- Start node Properties의 수동 로컬 엔드포인트 UI에서 `localIp` 입력을 제거한다.
- Start node Properties의 포트 입력 라벨을 i18n copy로 변경한다.
- 영어 copy는 `Port`, 한국어 copy는 `포트`를 제공한다.
- 관련 component test를 갱신해 IP 입력이 사라지고 포트 라벨이 i18n으로 렌더링되는지 확인한다.

### Success Criteria
- Start Properties 수동 할당 ON 상태에서 `Local IP` 입력이 보이지 않는다.
- Start Properties 수동 할당 ON 상태에서 포트 입력 라벨은 locale copy를 통해 표시된다.
- PBX 설정, DN 설정, register/auth 동작은 변경되지 않는다.
- 기존 `localPort` 저장/업데이트 동작은 유지된다.

### Non-Goals
- Start Pool Properties의 local endpoint UI는 이 bug 범위에서 변경하지 않는다.
- Go engine의 `localIp` 호환 필드 제거는 하지 않는다.
- NAT 설정 UI나 별도 네트워크 설정 설계는 하지 않는다.
- 기존 시나리오 데이터 마이그레이션은 하지 않는다.

### Open Questions
- 없음.

### Suggested Validation
- `npm exec vitest -- src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx --run`
- `npm run build`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/lib/i18n/messages.ts`
- Likely sequential dependencies:
  - Add i18n copy before updating component/test expectations.
