# TeleFlow Architecture

## 시스템 경계

TeleFlow는 Wails 기반 데스크톱 애플리케이션이다. 주요 경계는 다음과 같다.

- Go 백엔드: application service, SIP runtime adapter, Wails 바인딩
- React 프론트엔드: 시나리오 빌더, 실행 모니터, 설정/UI 상태
- Monorepo 경계: `apps/app`은 사용자 제품(데스크톱 앱 + CLI), `apps/server`는 서버 제품(라이선스/트라이얼 서버 + 체크아웃 웹훅), `apps/web`은 웹 제품(포털·판매/다운로드 surface)
- 문서 계층: 제품 설명, 요구사항, 설계 근거, 실행 계획, 아카이브

## 기술 스택

| 레이어 | 기술 | 버전 | 용도 |
|--------|------|------|------|
| Desktop Framework | Wails | v2.9.x | Go + WebView 데스크톱 앱 |
| Backend | Go | 1.23+ | SIP 엔진, 시나리오 실행기 |
| SIP Library | emiago/diago | latest | SIP UA 인스턴스 관리, 통화 제어 |
| Frontend | React | 18.x | UI 렌더링 |
| Build Tool | Vite | 5.x | 프론트엔드 빌드 |
| Language | TypeScript | 5.x | 타입 안전성 |
| Node Editor | @xyflow/react | 12.x | 시나리오 빌더 |
| UI Components | shadcn/ui | latest | 일관된 UI 컴포넌트 |
| Styling | Tailwind CSS | v4 | 유틸리티 기반 스타일링 |
| State Management | Zustand | latest | 전역 상태 관리 |

## 시스템 구조

```text
┌─────────────────────────────────────────────────────┐
│                   Wails Desktop App                 │
├────────────────────────┬────────────────────────────┤
│      Go Backend        │      React Frontend        │
│                        │                            │
│  ┌──────────────────┐  │  ┌──────────────────────┐  │
│  │ App Execution    │  │  │  Scenario Builder    │  │
│  │ Service          │◄─┼──┤  (XYFlow Canvas)     │  │
│  └────────┬─────────┘  │  └──────────────────────┘  │
│           │            │                            │
│  ┌────────▼─────────┐  │  ┌──────────────────────┐  │
│  │ SIP Runtime      │──┼──►  Execution Monitor   │  │
│  │ Adapter (diago)  │  │  │  (로그/타임라인)      │  │
│  └────────┬─────────┘  │  └──────────────────────┘  │
│           │            │                            │
│  ┌────────▼─────────┐  │  ┌──────────────────────┐  │
│  │ Wails Bindings   │──┼──►  UI Components       │  │
│  │ (Go↔JS Bridge)   │  │  │  (shadcn/ui)         │  │
│  └──────────────────┘  │  └──────────────────────┘  │
└────────────────────────┴────────────────────────────┘
```

### Go Backend 구조

- **Execution Application Service**: `internal/app/execution`이 시나리오 실행 use case 진입점과 실행 이벤트 계약을 소유한다.
- **SIP Runtime Adapter**: `internal/adapters/sip/diago`가 diago 기반 N개 SIP UA 인스턴스 관리와 Command/Event 실행을 담당한다.
- **Wails Bindings**: 프론트엔드와 통신하는 Go 구조체. 구현은 `internal/adapters/wails/binding`이 소유한다.
- **Desktop Entrypoint**: `apps/app/desktop`이 Wails 앱 시작점과 데스크톱 전용 build/frontend asset을 소유한다.
- **CLI Entrypoint**: `apps/app/cli`가 CLI 실행 surface를 소유하고 application service와 저장소 adapter를 조립한다.
- **Server Entrypoints**: `apps/server/license-server`(트라이얼·라이선스 서버)와 `apps/server/checkout-webhook`(Stripe 웹훅 서버)는 composition root만 담당한다.
- **Server Capabilities**: `internal/core/trial`, `internal/core/sales`, `internal/core/license`가 도메인/port를 소유하고, `internal/app/trial`, `internal/app/sales`가 use case를 오케스트레이션하며, `internal/adapters/http/*`, `sqlite/trial`, `smtp/trial`, `receipts`, `stripe`가 어댑터를 구현한다.
- **Core Packages**: `internal/core`는 도메인 모델과 port 계약을 담는다. Wails, SQLite, diago 같은 기술 구현은 직접 import하지 않는다.
- **Adapters**: `internal/adapters`는 Wails binding/event/logbridge, SQLite repository, SIP diago runtime 등 core port를 구현하거나 외부 framework와 연결하는 코드를 담는다. `in/out` 디렉터리는 강제하지 않고 기술명으로 구분한다.
- **App Capabilities**: `internal/app`은 TeleFlow 앱 자체의 use case와 운영 기능을 담는다. `internal/app/execution`은 실행 use case, `internal/app/update`는 릴리스 manifest 확인과 업데이트 상태 저장을 소유한다.

### Port Ownership 규칙

- `internal/core/*/ports`는 도메인 계약을 표현하는 port만 둔다. 예: 시나리오 저장소, 실행 이벤트, 업데이트 manifest fetcher처럼 도메인 모델과 직접 연결되고 여러 app/use case에서 공유될 수 있는 계약.
- `internal/app/*`는 특정 use case orchestration에만 필요한 local outbound port를 소유할 수 있다. 예: `internal/app/execution.Runner`처럼 실행 use case가 compiled scenario를 runtime adapter에 넘기기 위한 계약.
- 새 port는 먼저 `internal/app/<capability>`에 둘지 검토한다. 둘 이상의 capability가 공유하거나 core domain contract로 안정화된 뒤에만 `internal/core/<domain>/ports`로 승격한다.
- `internal/adapters/*`는 app local port와 core port를 구현할 수 있다. adapter 구현은 `internal/app/*` 또는 `internal/core/*`를 import할 수 있지만, `internal/core/*`는 adapter, app, framework를 import하지 않는다.
- `apps/*`는 composition root다. app service, adapter 구현, config를 조립하고 runtime lifecycle을 연결한다.

### React Frontend 구조

- **Scenario Builder**: XYFlow 기반 드래그앤드롭 시나리오 에디터
- **Execution Monitor**: 실시간 메시지 애니메이션 + 로그/타임라인 패널
- **Node Palette**: Command/Event 노드를 사이드바에서 캔버스로 드래그
- **Desktop Frontend**: React 앱은 `apps/app/desktop/frontend`에 둔다.
- **Web Surface**: `apps/web`이 포털·판매/다운로드 등 웹 surface를 소유한다.')

### Frontend Route / Workspace 계약

- `/flow`는 시나리오를 선택하지 않은 workspace shell이다. 이 경로에서는 builder/canvas를 mount하지 않는다.
- `/flow/:id`는 실제 편집 경로다. 현재 시나리오 식별자는 route param에서 읽는다.
- flow 좌측 패널 상태와 마지막 열린 시나리오 정보는 `workspace-layout-store`가 소유한다.
- `scenario-store`는 현재 시나리오 identity를 소유하지 않고 dirty/save 같은 편집 세션 상태만 유지한다.
- settings route는 `/settings/general`, `/settings/sip`, `/settings/media`를 기준 경로로 사용한다.

## Command/Event 노드 모델

### Command 노드

| Command | 공식 입력 계약 | 설명 | 구현 매핑 |
|---------|------------------|------|-----------|
| MakeCall | `number` | 번호 기반 대상에게 발신 | `Diago.Invite()` |
| Answer | 없음 | 현재 수신 문맥의 dialog 응답 | `Dialog.AnswerOptions()` |
| Respond | `responseCode` | 현재 수신 문맥에 SIP provisional/final response 전송 | `Dialog.Respond()` |
| Release | 없음 | 현재 dialog 종료 | `Dialog.Hangup()` |
| PlayAudio | `filePath` | 현재 dialog에 WAV 재생 | `dialog.Media().Play*` |
| SendDTMF | `digits`, `intervalMs` | 현재 dialog에 DTMF 전송 | `dialog.Media().DTMF*` |
| Hold | 없음 | 현재 dialog 보류 | `Dialog.ReInvite()` |
| Retrieve | 없음 | 현재 dialog 보류 해제 | `Dialog.ReInvite()` |
| BlindTransfer | `number` | 현재 dialog를 지정 번호로 블라인드 전환 | `Dialog.Refer()` |
| MuteTransfer | `primaryCallId`, `consultCallId` | 두 dialog 문맥을 사용한 상담 전환 | `Dialog.ReferOptions()` |

### Event 노드

| Event | 설명 | 트리거 조건 |
|-------|------|-------------|
| INCOMING | 수신 통화 대기 | INVITE 수신 |
| DISCONNECTED | 통화 종료 대기 | BYE/종료 감지 |
| RINGING | 링잉 감지 | 180 Ringing |
| TIMEOUT | 지정 시간 대기 | 설정 시간 초과 |
| HELD | 보류 상태 변경 | Re-INVITE 미디어 변경 |
| RETRIEVED | 보류 해제 감지 | Re-INVITE 미디어 복구 |
| TRANSFERRED | 전환 이벤트 대기 | REFER 수신 |
| DTMFReceived | DTMF 수신 | RTP DTMF |

### Command 계약 원칙

- `v1.6` 기준 `MakeCall`과 `BlindTransfer`는 URI가 아니라 `number`를 공식 입력으로 사용한다.
- 여기서 `number`는 숫자형이 아니라 string field name이며, `_`를 포함한 식별자도 허용한다.
- `Respond`는 pending inbound dialog에 대한 `responseCode` 입력을 사용하며, provisional `100-199` 또는 non-2xx final `300-699` 범위만 허용한다.
- `Answer`는 `200 OK` answer path 전용이다.
- `Release`, `Hold`, `Retrieve`는 개별 설정값이 없는 문맥 노드다.
- 추천 DN 선택과 직접 입력 모두 최종 저장값은 동일한 `number` 문자열 하나로 수렴한다.
- 외부 번호를 어떤 SIP URI로 변환하는지는 Command contract가 아니라 서비스 해석 계층 책임이다.
- 구현 기준 해석 우선순위는 `local DN -> source SIP Instance PBX config` 이다.
- old scenario compatibility를 위해 `targetUri`, `targetUser`, `targetHost`는 parser/executor fallback으로만 유지한다.
- 상세 근거는 [v1/designs/2026-03-24-v1-6-command-number-first.md](v1/designs/2026-03-24-v1-6-command-number-first.md)에 둔다.

## 문서 아키텍처

문서는 루트 운영 문서와 version 문서로 분리한다.

- 루트 문서
  - `STATE.md`: 현재 active version과 진행 상태
  - `ROADMAP.md`: 버전 흐름과 다음 작업 방향
  - `ARCHITECTURE.md`: 코드/도메인 구조와 공통 규칙
- `vN/designs/`
  특정 version의 설계 결정과 제품 변경 근거를 둔다.
- `vN/research/`
  기술 조사와 검증 근거를 둔다.
- `vN/plans/`
  해당 version의 진행 중이거나 다음에 실행할 plan을 둔다.
- `vN/completed/`
  종료된 plan과 historical execution record를 둔다.

## Source Of Truth

- 릴리스 버전: 루트 [../VERSION](../VERSION)
- Desktop package metadata: `apps/app/desktop/build/config.yml`의 `info.version`은 루트 `VERSION`을 mirror하며 `task version:check`가 drift를 차단한다.
- 현재 운영 상태: [STATE.md](STATE.md)
- 릴리스/마일스톤 흐름: [ROADMAP.md](ROADMAP.md)
- active version이 있으면 해당 `docs/vN/designs/`
- active version이 있으면 해당 `docs/vN/research/`
- active version이 있으면 해당 `docs/vN/plans/`, 종료 이력은 `docs/vN/completed/`

## 운영 원칙

- 루트 문서는 현재 version을 가리키는 얇은 운영 진입점으로 유지한다.
- 설계, 조사, 실행 기록은 version 디렉터리 아래에서 관리한다.
- 구현 근거는 코드 옆이 아니라 `docs/vN/` 문서 트리 안에 둔다.
- legacy 문서는 유지하지 않고, 새 작업은 version 계약만 사용한다.

## 구현 컨벤션

### Go

- 패키지명: 소문자, 단수형 (`engine`, `scenario`, `binding`)
- 에러 처리: `fmt.Errorf` + `%w` 래핑
- 로깅: `slog` 사용
- 의존 방향: `apps/*`가 `internal/app/*`와 필요한 adapter를 조립한다. `internal/app/*`는 core domain/ports와 app-local ports를 사용한다. `internal/adapters/*`는 app-local ports 또는 core ports를 구현한다. `internal/core/*`는 adapter/app/framework 패키지를 참조하지 않는다.
- 앱 자체 기능: 제품 도메인이 아닌 배포/버전/설정 같은 기능은 `internal/app/*` 아래에 둔다.
- Wails 전용 binding, runtime event, log bridge는 `internal/adapters/wails/*` 아래에 둔다.
- SIP/diago 전용 runtime 구현은 `internal/adapters/sip/diago/*` 아래에 둔다.

### TypeScript/React

- 컴포넌트: PascalCase, 함수형 컴포넌트
- 상태관리: Zustand store
- 스타일링: Tailwind CSS 유틸리티 클래스
- 경로 별칭: `@/` → `src/`

### Git

- 커밋 메시지: Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`)
- 브랜치: `main`, `feat/*`, `fix/*`
