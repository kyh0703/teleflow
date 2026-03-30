---
feature: builder-command-contrast
status: plan_ready
created_at: 2026-03-30T20:05:00+09:00
---

# Builder Command Contrast

## Goal

- scenario builder에서 `Command` palette item과 command node accent가 더 분명하게 보이도록 command 색상 대비를 올린다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-30-v2-builder-node-category-colors.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`가 palette와 node shell의 category color source of truth다.
  - 현재 command theme는 `violet-50` 중심이라 좌측 palette에서 흰 배경과의 구분이 약하다.
  - 현재 `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`는 `NodeShell`에 `tone="command"`를 넘기지 않아 canvas command node accent가 빠져 있다.
- User brief:
  - command 색상이 보라색 계열인데 잘 안 보이는 것 같으니 확인하고 조정해 달라.

## Plan Handoff

### Scope for Planning

- command category에 한해 palette item, section title, node shell accent 토큰을 더 또렷한 violet 대비로 조정한다.
- `CommandNode`가 다시 `tone="command"`를 사용하도록 연결해 canvas에서도 command category 색이 보이게 만든다.
- 관련 builder node tests만 최소 범위로 갱신한다.

### Success Criteria

- 좌측 `Commands` palette item이 기존보다 더 진한 border/background/icon/text 대비를 가진다.
- canvas의 command node가 `NodeShell` command tone을 사용해 palette와 같은 계열 accent를 가진다.
- SIP Instance, Event, selection/running/error 강조 규칙은 그대로 유지된다.
- targeted Vitest와 `frontend` build가 통과한다.

### Non-Goals

- SIP Instance/Event 색상 재조정
- builder layout, spacing, typography 변경
- edge/handle/connection line 색상 변경

### Open Questions

- 없음. command category만 닫힌 범위로 조정하면 된다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
- `cd frontend && npm run build`
