---
feature: settings-sip-readonly-table-edit-modal
status: plan_ready
created_at: 2026-04-29T10:12:06+09:00
---

# Settings SIP Readonly Table Edit Modal

## Goal

- Settings SIP 설정 목록을 TanStack Table 기반의 읽기 전용 row list로 렌더링하고, row double click 시 OverlayKit modal에서 해당 SIP 설정을 수정한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/sip-pbx-settings-modal.md`
- Existing system facts:
  - Settings SIP 화면은 `frontend/src/features/settings/components/settings-panel.tsx`가 렌더링한다.
  - PBX/SIP 설정 추가는 이미 `frontend/src/features/settings/components/pbx-settings-modal.tsx`의 `overlay-kit` modal helper를 사용한다.
  - `@tanstack/react-table`과 `overlay-kit`은 `frontend/package.json` dependencies에 있다.
  - 현재 SIP 설정 row는 shadcn `Table` 안에서 `Input`/`Select`를 직접 렌더링해 즉시 수정된다.
  - 삭제 버튼은 `showConfirmModal` 확인 후 `removePbxInstance`를 호출한다.
- User brief:
  - settings SIP 설정 UI에 TanStack Table을 사용한다.
  - 테이블은 row만 보여주고 바로 수정되지 않게 한다.
  - row double click 시 OverlayKit modal을 띄워 수정한다.
  - 삭제 버튼은 현재처럼 유지한다.

## Plan Handoff
### Scope for Planning
- `SettingsPanel`의 SIP 설정 table data model을 TanStack Table column/row rendering으로 전환한다.
- name, address, port, transport, expires 값은 읽기 전용 text로 표시하고 inline `Input`/`Select` 편집을 제거한다.
- row double click handler에서 기존 `showPbxSettingsModal`을 edit mode로 열고, confirm된 값만 `updatePbxInstance`로 저장한다.
- delete icon button은 action column에 유지하고, double click event와 충돌하지 않도록 click propagation을 막는다.
- 관련 SettingsPanel 테스트를 갱신해 inline controls 부재, double click edit modal 저장, cancel 시 미저장, delete 동작 유지를 검증한다.

### Success Criteria
- SIP 설정 table은 `@tanstack/react-table`을 통해 row/cell을 렌더링한다.
- 각 row는 일반 display text로만 보이며 바로 수정할 수 있는 input/select가 없다.
- row double click 시 기존 OverlayKit modal form이 현재 row 값으로 열린다.
- modal confirm 시 해당 row만 갱신되고, cancel/close 시 저장되지 않는다.
- 삭제 버튼은 계속 노출되며 기존 confirm/delete 흐름을 유지한다.
- delete button click은 edit modal을 열지 않는다.

### Non-Goals
- PBX/SIP 설정 저장 스키마와 Zustand persist version을 바꾸지 않는다.
- 추가 modal의 기본 동작은 변경하지 않는다.
- SIP engine/backend runtime 계약은 변경하지 않는다.
- table sorting/filtering/pagination은 추가하지 않는다.
- settings 전체 layout/theme refresh는 포함하지 않는다.

### Open Questions
- 없음. 현재 요구는 단일 Settings SIP UI vertical slice로 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/settings/components/settings-panel.test.tsx src/features/settings/components/pbx-settings-modal.test.tsx`
- `cd frontend && npm run build`
- `manual: /settings/sip에서 row는 읽기 전용이고 double click으로 수정 modal이 열리며 delete button은 기존처럼 동작하는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/features/settings/components/settings-panel.test.tsx`
  - optionally `frontend/src/features/settings/components/pbx-settings-modal.tsx` if edit/add copy needs minor modal title support
- Shared files to avoid touching in parallel:
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/features/settings/components/settings-panel.test.tsx`
- Likely sequential dependencies:
  - First adapt `SettingsPanel` rendering and edit handler, then update tests around the new row interaction contract.
