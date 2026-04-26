---
feature: notices-release-notes
status: plan_ready
created_at: 2026-04-26T20:23:06+09:00
---

# Notices Release Notes

## Goal

- `/flow` 메인페이지에 공지사항/릴리즈노트 영역을 추가해 최신 공지, 업데이트 노트, 전체 보기 진입점을 제공한다.
- 관리자가 앱 안에서 마크다운 에디터로 공지/업데이트 노트를 작성, 수정, 게시할 수 있게 하고 SQLite 데이터베이스에 저장한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - active version은 `v3`다.
  - TeleFlow는 Wails 기반 desktop app이며 Go backend, Bun SQLite repository, React frontend, Wails generated bindings 구조를 사용한다.
  - 현재 SQLite 저장소는 `internal/scenario/repository.go`가 `projects`, `scenarios` table을 생성하고 동일 DB connection을 소유한다.
  - `/flow` root는 `frontend/src/routes/flow.index.tsx`에서 scenario를 선택하지 않은 workspace shell로 렌더링된다.
  - 기존 frontend는 별도 markdown editor dependency가 없으므로 이번 작업은 새 의존성 없이 textarea 기반 markdown 작성/미리보기로 시작한다.
  - 첨부 이미지의 핵심 UI는 공지사항 카드, category badge(`공지`, `업데이트`), 날짜, 제목, 강조된 최신 항목 border, `전체 보기` 링크다.
- User brief:
  - `$add-feature [Image #1] 우리 플로우 메인페이지에 이런 공지사항(릴리즈노트) 이런게 필요한것 같아 마크다운에디터 써서 만들어주고 디비에도 있어야될것같네`

## Plan Handoff
### Scope for Planning
- backend persistence를 추가한다.
  - `notices` 또는 동등한 table을 SQLite에 생성한다.
  - 필드는 최소 `id`, `category`, `title`, `body_markdown`, `published`, `published_at`, `created_at`, `updated_at`를 포함한다.
  - category는 `notice`/`update` 같은 저장값과 UI label(`공지`/`업데이트`) 매핑을 분리한다.
  - 최신 공지 목록은 게시된 항목을 `published_at DESC`, `updated_at DESC` 기준으로 반환한다.
- Wails binding/API를 추가한다.
  - 최신 공지 목록 조회
  - 전체 공지 목록 조회
  - 공지 생성/수정/게시 상태 변경
  - 필요한 DTO와 frontend generated bindings 갱신 또는 프로젝트의 기존 binding generation 흐름에 맞춘 타입 보강
- frontend markdown editor UI를 추가한다.
  - 새 dependency 없이 textarea 기반 마크다운 입력과 기본 preview를 제공한다.
  - 제목, category, published 여부, publish date를 편집할 수 있다.
  - 관리 화면 진입은 기존 navigation 구조 안에서 과도한 새 IA 없이 배치한다.
- `/flow` root 메인페이지에 공지사항/릴리즈노트 preview를 배치한다.
  - 이미지처럼 카드형 목록, category badge, 날짜, 제목, 최신 항목 강조 border, `전체 보기` affordance를 제공한다.
  - 공지가 없을 때 빈 상태를 제공한다.
  - 기존 scenario tree/sidebar와 `/flow` workspace shell 계약은 유지한다.
- 테스트를 추가/갱신한다.
  - repository CRUD/list ordering
  - binding/API happy path
  - frontend hook/component render, empty state, latest item emphasis, editor save interaction

### Success Criteria
- 앱 재시작 후에도 공지/릴리즈노트가 SQLite에 유지된다.
- 관리자는 마크다운 본문을 작성/수정하고 게시 여부를 조정할 수 있다.
- `/flow` root에서 게시된 최신 공지가 첨부 이미지와 유사한 밀도의 목록 UI로 보인다.
- `공지`, `업데이트` 배지와 날짜, 제목, `전체 보기`가 명확히 보이고 최신 항목은 border/spacing으로 강조된다.
- 공지가 없을 때 사용자에게 어색한 빈 패널이나 런타임 에러가 보이지 않는다.
- 기존 scenario 생성/저장/실행 관련 동작은 변경되지 않는다.
- Go tests와 frontend build/test가 통과한다.

### Non-Goals
- 원격 CMS, SaaS 관리자, 로그인/권한 시스템 추가
- 이미지 업로드, 파일 첨부, markdown AST sanitizer 라이브러리 도입
- 릴리즈 자동 배포/업데이트 서버 연동
- `/flow/:id` scenario builder canvas 동작 변경
- 새 npm/go dependency 추가

### Open Questions
- 없음. 관리 권한은 현재 desktop app local operator 기준으로 보고, 새 auth/role 체계는 범위에서 제외한다.

### Suggested Validation
- `go test ./internal/scenario ./internal/binding`
- `cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx src/features/notices`
- `cd frontend && npm run build`
- manual: 공지 없음 상태, 공지 생성, 마크다운 preview, 게시/미게시 전환, `/flow` root 최신 공지 목록, 전체 보기 진입을 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - backend persistence: `internal/scenario/repository.go`, `internal/scenario/*notice*`, `internal/scenario/*notice*_test.go`
  - Wails binding/API: `internal/binding/*notice*`, `app.go`, generated frontend bindings
  - frontend API/state/editor: `frontend/src/features/notices/**`
  - flow root presentation: `frontend/src/routes/flow.index.tsx`, `frontend/src/routes/-flow.index.test.tsx`
- Shared files to avoid touching in parallel:
  - `app.go`
  - `frontend/src/routes/flow.index.tsx`
  - generated `frontend/bindings/**`
  - repository schema initialization in `internal/scenario/repository.go`
- Likely sequential dependencies:
  - backend data contract first, Wails binding second, frontend hook/editor third, `/flow` root preview fourth, full build/test last.
