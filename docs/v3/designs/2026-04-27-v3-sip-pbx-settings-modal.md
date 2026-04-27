---
feature: sip-pbx-settings-modal
status: plan_ready
created_at: 2026-04-27T14:26:23+09:00
---

# SIP PBX Settings Modal

## Goal

SIP 설정의 PBX 설정 추가 흐름을 기존 즉시 행 추가 방식에서 `overlay-kit` 기반 모달 입력 흐름으로 바꿔, 사용자가 확인을 누르는 시점에만 새 PBX 설정이 저장되도록 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-22-v3-scenario-register-requires-pbx-host.md`
- Existing system facts:
  - `frontend/src/features/settings/components/settings-panel.tsx`의 추가 버튼은 현재 `addPbxInstance()`를 즉시 호출하고 빈 PBX 행을 테이블 아래에 추가한다.
  - PBX 설정은 `frontend/src/features/settings/store/app-settings-store.ts`의 persisted `pbxInstances`에 저장된다.
  - 앱은 이미 `OverlayProvider`를 사용하고, confirm/text input modal은 `overlay-kit`의 `overlay.openAsync` 패턴을 따른다.
  - 삭제 confirm 모달과 설정 패널 테스트가 이미 있어, modal helper와 SettingsPanel 테스트 패턴을 재사용할 수 있다.
- User brief:
  - `SIP 설정에 PBX설정 추가 버튼있자나 저거 그냥 toss-overlaykit으로 모달로 변경해줄래? 아래 추가하는 방식도 괜찮긴한데 저장되는시점이 불명확해서 나는 별로 맘에안들어`

## Plan Handoff
### Scope for Planning
- PBX 추가 버튼 클릭 시 빈 테이블 행을 바로 만들지 않고, `overlay-kit` 모달을 열어 PBX 이름, 주소, 포트, transport, register expires 값을 입력받게 한다.
- 모달에서 확인한 경우에만 새 PBX 설정을 store에 추가하고 success toast를 표시한다.
- 취소, overlay close, 또는 유효하지 않은 입력에서는 store에 새 항목을 만들지 않는다.
- 기존 테이블 내 PBX 편집, 삭제 confirm, persisted store migration, scenario PBX selection semantics는 유지한다.

### Success Criteria
- 추가 버튼 클릭 직후에는 `pbxInstances`가 변경되지 않는다.
- 모달 확인 시 입력값이 반영된 PBX 설정이 한 번만 추가된다.
- 모달 취소 시 아무 설정도 저장되지 않고 success toast도 뜨지 않는다.
- 주소 validation은 기존 IPv4 validation과 일관되며, invalid address는 확인 저장을 막는다.
- SettingsPanel 관련 테스트가 modal confirm/cancel/add payload 경로를 검증한다.

### Non-Goals
- PBX 설정 데이터 모델 변경
- 기존 PBX 행 편집 방식을 모달 편집 방식으로 변경
- SIP runtime, scenario validation, PBX routing semantics 변경
- app-wide modal 디자인 시스템 전면 재작업

### Open Questions
- 없음. 기본 transport/register interval은 현재 store 기본값인 `UDP`/`300`을 유지한다.

### Suggested Validation
- `cd frontend && npm test -- --run src/features/settings/components/settings-panel.test.tsx`
- `cd frontend && npm run typecheck` 또는 프로젝트의 기존 frontend 검증 명령
- manual: SIP 설정 화면에서 추가 버튼 클릭 후 cancel하면 행이 생기지 않는지 확인
- manual: modal에 유효한 PBX 값을 입력하고 확인하면 테이블에 해당 값이 저장되는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/features/settings/components/settings-panel.test.tsx`
  - 필요 시 `frontend/src/components/modal/`에 PBX-specific modal helper 추가
  - 필요 시 `frontend/src/lib/i18n/messages.ts`에 modal copy 추가
- Shared files to avoid touching in parallel:
  - `frontend/src/features/settings/store/app-settings-store.ts`
  - `frontend/src/components/modal/modal.tsx`
  - `frontend/src/lib/i18n/messages.ts`
- Likely sequential dependencies:
  - modal helper API를 먼저 정한 뒤 SettingsPanel에서 호출하고, 마지막에 tests/i18n copy를 정렬한다.
