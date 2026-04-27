---
feature: notices-release-notes
status: plan_ready
created_at: 2026-04-26T20:23:06+09:00
---

# Notices Release Notes

## Goal

- `/flow` 메인페이지에 공지사항/릴리즈노트 영역을 추가해 최신 공지, 업데이트 노트, 전체 보기 진입점을 제공한다.
- 공지 데이터는 앱 업데이트에 묶지 않고 원격 HTTPS feed에서 직접 가져오는 방향으로 둔다.
- 이번 slice는 `/flow` home에 정적 디자인 요소만 배치하고, 백엔드/SQLite/외부 호출 구현은 제외한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - active version은 `v3`다.
  - TeleFlow는 Wails v3 기반 desktop app이며 Go backend, SQLite repository, React frontend, Wails generated bindings 구조를 사용한다.
  - 현재 업데이트 확인은 `internal/update/service.go`가 원격 manifest URL을 저장하고 HTTPS JSON을 가져와 `release_notes`를 캐시한다.
  - 공지사항처럼 배포 후에도 바뀌어야 하는 콘텐츠는 Wails 앱 업데이트에 포함하면 새 공지마다 앱을 다시 배포해야 하므로 부적합하다.
  - 앱 안에서 별도 웹서버를 여는 방식이 아니라, 운영자가 관리하는 원격 HTTPS JSON feed를 앱이 직접 호출하는 구조가 적합하다.
  - `/flow` root는 `frontend/src/routes/flow.index.tsx`에서 scenario를 선택하지 않은 workspace shell로 렌더링된다.
  - 현재 코드에는 notice 관련 Go binding, frontend feature folder, `/flow` 공지 UI가 없다.
  - 첨부 이미지의 핵심 UI는 공지사항 카드, category badge(`공지`, `업데이트`), 날짜, 제목, 강조된 최신 항목 border, `전체 보기` 링크다.
- User brief:
  - `$add-feature [Image #1] 우리 플로우 메인페이지에 이런 공지사항(릴리즈노트) 이런게 필요한것 같아 마크다운에디터 써서 만들어주고 디비에도 있어야될것같네`

## Plan Handoff
### Scope for Planning
- `/flow` root 메인페이지에 정적 공지사항/릴리즈노트 preview 디자인을 배치한다.
  - 아직 backend/API를 붙이지 않고, 나중에 원격 feed item을 연결할 수 있는 presentation shape만 만든다.
  - `공지`, `업데이트` badge, 날짜 자리, 제목, 요약, `전체 보기` affordance를 제공한다.
  - 첨부 이미지의 큰 4분할 대시보드는 따르지 않고, 현재 TeleFlow landing hero와 조화되는 낮은 밀도의 공지 영역으로 배치한다.
  - 기존 scenario tree/sidebar와 `/flow` workspace shell 계약은 유지한다.
- 테스트를 추가/갱신한다.
  - `/flow` root에서 공지 preview heading, items, 전체 보기 affordance가 렌더링되는지 확인한다.

### Success Criteria
- `/flow` root에서 공지 preview 디자인이 현재 TeleFlow landing UI와 어울리는 목록 UI로 보인다.
- `공지`, `업데이트` 배지와 날짜, 제목, `전체 보기`가 명확히 보이고 최신 항목은 border/spacing으로 강조된다.
- 기존 scenario 생성/저장/실행 관련 동작은 변경되지 않는다.
- 관련 frontend test와 build가 통과한다.

### Non-Goals
- 앱 내부 markdown 작성/수정 관리자
- SQLite 저장/cache
- Go backend/Wails binding/API
- 실제 외부 feed 호출
- 원격 CMS, SaaS 관리자, 로그인/권한 시스템 추가
- 이미지 업로드, 파일 첨부, markdown AST sanitizer 라이브러리 도입
- 릴리즈 자동 배포/앱 업데이트 설치 기능 변경
- `/flow/:id` scenario builder canvas 동작 변경
- 새 npm/go dependency 추가

### Open Questions
- 실제 feed를 붙일 때 URL 설정 위치와 fallback UX를 별도 feature로 정한다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow` root에서 hero 아래 공지 preview가 잘 보이고 좁은 화면에서 레이아웃이 깨지지 않는지 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - flow root presentation: `frontend/src/routes/flow.index.tsx`, `frontend/src/routes/-flow.index.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/routes/flow.index.tsx`
- Likely sequential dependencies:
  - 디자인 preview 먼저 배치하고, 실제 external feed 연동은 후속 feature로 분리한다.
