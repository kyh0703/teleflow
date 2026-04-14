---
feature: ringing-inline-early-media-picker
status: plan_ready
created_at: 2026-04-14T17:05:00+09:00
---

# Ringing Inline Early Media Picker

## Goal

- `Ringing` command의 early media 파일 선택을 우측 properties panel이 아니라 node 본문에서 직접 처리하게 바꾸고, 파일 선택 여부에 따른 `180/183` 동작은 요약 문구 대신 inline control 상태로 드러나게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/ringing-command-and-alerted-event.md`
- Existing system facts:
  - backend/executor는 이미 `filePath`가 없으면 `180 Ringing`, 있으면 `183 Session Progress + SDP`를 보내도록 구현되어 있다.
  - 현재 builder는 `frontend/src/features/scenario/builder/components/properties/ringing-properties.tsx`에서만 WAV 선택 UI를 제공하고, node summary는 `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`에서 `180 Ringing` 또는 파일명을 텍스트로만 보여준다.
  - `frontend/src/features/scenario/builder/lib/command-number.ts` 기준으로 `Ringing`은 inline editor 대상이 아니어서 선택 동작을 node 내부에 둘 수 없다.
  - `SelectWAVFile` Wails binding은 이미 존재하며 `PlayAudio` property picker에서 재사용 중이다.
- User brief:
  - `SelectFile누르는게 오른쪽 프로퍼티 속성창에 있는데 이렇게 하지말고 Ringing노드에서 바로 파일 선택하게 해줘 그리고 선택되면 183 아니면 180 이니깐 180 Ringing이라는 문구 노드에 있는것도 다 지워줘`

## Plan Handoff
### Scope for Planning
- `Ringing` command를 inline editor 대상에 포함해 node 내부에서 WAV 선택/변경/해제를 직접 처리한다.
- node 요약의 고정 `180 Ringing` 텍스트는 제거하고, 선택된 파일이 있을 때만 파일명 badge 또는 control 상태로 보이게 정리한다.
- 우측 properties panel에서는 `Ringing` 전용 early media section을 제거해 동일 기능이 두 군데에 중복 노출되지 않게 한다.
- 관련 frontend 테스트를 갱신해 node inline UX와 properties panel 정리 계약을 고정한다.

### Success Criteria
- `Ringing` node에서 우측 properties panel을 열지 않고도 WAV 파일을 선택, 변경, 해제할 수 있다.
- 파일이 없을 때 node에 `180 Ringing` 고정 summary 문구가 보이지 않는다.
- 파일이 선택되면 node에서 파일명이 보이고, 실행 contract는 기존대로 `183 Session Progress + SDP` 경로를 사용한다.
- properties panel은 `Ringing`용 파일 선택 버튼을 더 이상 렌더하지 않는다.

### Non-Goals
- backend `Ringing` executor 동작 변경
- `PlayAudio` command의 picker UX 재설계
- `Ringing` command 외 다른 node를 inline editor로 전환하는 작업

### Open Questions
- 없음. 현재 schema/runtime contract는 유지하고 builder 렌더링 위치만 옮기면 된다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow 에서 Ringing node 자체에서 Select File/Change/Clear가 동작하고, 파일이 없을 때 180 Ringing 문구가 더 이상 보이지 않는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - inline editor contract: `frontend/src/features/scenario/builder/lib/command-number.ts`
  - Ringing node UI: `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - test expectations: `frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx`, `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
- Likely sequential dependencies:
  - 먼저 `Ringing`을 inline editor 대상으로 승격한 뒤 node UI를 붙이고, 마지막에 properties/test 기대값을 정리하는 순서가 안전하다.
