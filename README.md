# TeleFlow

Visual SIP Scenario Builder — SIP 통화 시나리오를 시각적으로 설계하고 실행하는 데스크톱 애플리케이션

## 소개

TeleFlow는 SIP(Session Initiation Protocol) 통화 시나리오를 드래그앤드롭 방식으로 설계하고, 실시간으로 실행 및 모니터링할 수 있는 데스크톱 애플리케이션입니다.

### 주요 기능

- **비주얼 시나리오 빌더**: 노드 기반 플로우 에디터로 SIP 시나리오를 시각적으로 설계
- **실시간 실행 모니터링**: 시나리오 실행 시 각 노드의 상태 변화와 SIP 메시지를 실시간으로 추적
- **복수 Dialog 라우팅**: 같은 SIP 인스턴스 안에서 `callId`로 여러 통화를 분리 관리
- **Transfer 제어**: Hold/Retrieve/BlindTransfer/MuteTransfer 조합으로 고급 전환 시나리오 구성
- **미디어 재생**: WAV 또는 raw PCM 파일을 SIP 통화 중 재생 (8kHz mono PCM)
- **DTMF 송수신**: RFC 2833 기반 DTMF tone 전송 및 수신
- **코덱 설정**: PCMU/PCMA 코덱 선택 및 우선순위 설정
- **시나리오 저장/로드**: SQLite 기반 시나리오 영구 저장

## 기술 스택

| 구분 | 기술 |
|------|------|
| Framework | [Wails v3](https://v3.wails.io) (Go + Web Frontend) |
| Backend | Go 1.25+ |
| Frontend | React + TypeScript + [XYFlow](https://reactflow.dev) + Tailwind CSS |
| SIP Engine | [diago](https://github.com/emiago/diago) (SIP UA library) |
| Database | SQLite ([modernc.org/sqlite](https://pkg.go.dev/modernc.org/sqlite)) |
| 지원 플랫폼 | Linux, Windows, macOS |

## 사전 요구사항

- Go 1.25 이상
- Node.js 18 이상 + npm
- Wails CLI v3 (`go install github.com/wailsapp/wails/v3/cmd/wails3@latest`)
- Linux: `libgtk-3-dev`, `libwebkit2gtk-4.0-dev` 패키지

## 빌드 및 실행

### 개발 모드

```bash
task dev
```

핫 리로드가 활성화된 개발 서버가 시작됩니다. 프론트엔드 변경 시 자동으로 반영됩니다.

### 프로덕션 빌드

```bash
task build
```

배포 가능한 실행 파일이 `bin/` 디렉토리에 생성됩니다.

## 로컬 SIP 테스트 서버

반복 가능한 등록/인바운드 테스트가 필요하면 repo 안의 별도 runtime 디렉터리인 [`tools/local-sip-server/`](tools/local-sip-server/)를 사용합니다.

### 시작

```bash
docker compose -f tools/local-sip-server/compose.yml up -d --build
docker compose -f tools/local-sip-server/compose.yml ps
```

### 중지

```bash
docker compose -f tools/local-sip-server/compose.yml down -v
```

### 기본 접속 정보

| Field | Value |
|------|------|
| PBX Host | `127.0.0.1` |
| PBX Port | `5060` |
| Transport | `UDP` |

SIP Pool 테스트용 계정은 `1000`-`1999` 범위 1000개입니다. 전체 목록은 [`tools/local-sip-server/sip-pool-accounts.csv`](tools/local-sip-server/sip-pool-accounts.csv)에 있습니다.

| DN | Auth ID | Password |
|----|---------|----------|
| `1000` | `1000` | `tfp-1000-0aa8d3465610` |
| `1001` | `1001` | `tfp-1001-b3b2372c05fd` |
| `1002` | `1002` | `tfp-1002-639ba019271c` |

### PBX 경유 테스트 번호

| Number | Behavior |
|--------|----------|
| `600` | Asterisk `Echo()` |
| `700` | 등록된 `1001`로 라우팅 |
| `701` | 등록된 `1000`로 라우팅 |
| `702` | 등록된 `1002`로 라우팅 |

중요: TeleFlow는 번호 기반 `MakeCall`과 `BlindTransfer`를 항상 source SIP Instance의 PBX 설정으로 해석합니다. 다른 local SIP Instance DN과 번호가 같아도 앱 내부 loopback URI로 직통하지 않습니다. `600`, `700`, `701`, `702` 같은 helper extension은 PBX가 제공하는 echo/forward 시나리오를 검증할 때 사용하세요.

## 시나리오 작성 가이드

TeleFlow의 시나리오는 세 가지 유형의 노드로 구성됩니다:

### 1. SIP Instance 노드

SIP 통화의 참여자(UA, User Agent)를 나타냅니다.

| 속성 | 설명 |
|------|------|
| Label | 인스턴스 이름 (예: "Caller", "Callee") |
| DN | 전화번호/내선번호 (예: "100") |
| Register | SIP Registrar 등록 여부 |
| Codecs | 사용할 오디오 코덱 목록 (기본: PCMU, PCMA) |

### 2. Command 노드 (파란색)

SIP 통화에서 능동적으로 수행하는 동작입니다.

| Command | 설명 | 주요 속성 |
|---------|------|----------|
| **MakeCall** | 번호 기반 대상에게 SIP INVITE 전송 | `number`, `callId` |
| **Answer** | 수신 통화 응답 (200 OK) | 문맥 기반 |
| **Respond** | 수신 통화에 SIP response code 전송 | `responseCode`, `callId` |
| **Release** | 현재 dialog 종료 | 문맥 기반 |
| **Hold** | 특정 통화를 보류(sendonly) | 문맥 기반 |
| **Retrieve** | 보류한 통화를 재개(sendrecv) | 문맥 기반 |
| **BlindTransfer** | 현재 통화를 다른 번호로 직접 전환 | `number`, `callId` |
| **MuteTransfer** | 상담 통화 leg를 기준으로 Replaces REFER 전송 | `primaryCallId`, `consultCallId` |
| **PlayAudio** | WAV/raw PCM 파일 재생 | `callId`, `filePath` |
| **SendDTMF** | DTMF tone 전송 | `callId`, `digits`, `intervalMs` |

- `MakeCall`과 `BlindTransfer`의 입력 모델은 SIP URI가 아니라 `number: string` 기준입니다.
- 여기서 `number`는 숫자형이 아니라 string field name이며, `4300`, `4300_1`처럼 `_`를 포함한 값도 허용합니다.
- `Respond`는 pending inbound dialog에만 사용하며, provisional `100-199` 또는 non-2xx final `300-699` response code만 허용합니다.
- `Answer`는 `200 OK` answer path 전용입니다. `Respond`로 `2xx`를 보내지는 않습니다.
- `Answer`, `Release`, `Hold`, `Retrieve`는 별도 입력 필드가 없는 문맥 노드이며, `Assigned SIP Number`와 그래프 위치가 실행 의미를 결정합니다.
- 내부 SIP Instance DN 추천과 외부 번호 직접 입력은 같은 `number` 문자열 하나로 저장되는 것으로 정의합니다.
- 실행 시 `number`는 local DN 여부와 무관하게 source SIP Instance의 PBX 설정으로 outbound SIP URI를 구성합니다. PBX Host가 없으면 번호 기반 발신은 실패합니다.
- old scenario의 `targetUri` / `targetUser` / `targetHost`는 실행 호환성 fallback으로만 유지됩니다.

### 3. Event 노드 (노란색)

SIP 통화에서 특정 이벤트를 대기합니다.

| Event | 설명 | 주요 속성 |
|-------|------|----------|
| **INCOMING** | 수신 통화 대기 | `callId`, `timeout`, optional `matchMode`, optional `number` |
| **DISCONNECTED** | 상대방 통화 종료 대기 | `callId`, `timeout` |
| **RINGING** | 180 Ringing 수신 대기 | `callId` |
| **HELD / RETRIEVED / TRANSFERRED** | SIP 상태 변화 대기 | `callId`, `timeout` |
| **TIMEOUT** | 지정 시간만큼 대기 (딜레이) | `timeout` |
| **DTMFReceived** | DTMF tone 수신 대기 | `callId`, `expectedDigit`, `timeout` |

- `INCOMING`은 연결된 SIP Instance에서 inbound INVITE를 기다리는 이벤트입니다. caller filter를 비우면 아무 발신자나 허용하고, `matchMode: "caller_number"`와 `number`를 주면 해당 caller number만 통과시킵니다.
- `INCOMING.number`는 called DN이나 SIP Instance ownership을 정하는 값이 아니라 caller filter 값입니다. 어떤 인스턴스가 대기할지는 그래프 연결과 `Assigned SIP Number`가 결정합니다.
- legacy scenario처럼 `matchMode` 없이 `number`만 저장된 경우에도 기존과 동일하게 caller-number filter로 해석됩니다.

### 노드 연결

- **Success 분기** (기본): 노드 실행 성공 시 다음 노드로 이동
- **Failure 분기**: 노드 실행 실패 시 대안 경로로 이동 (예: 타임아웃 시 다른 동작 수행)

### Call ID 규칙

- 같은 SIP Instance 안의 각 통화는 `callId`로 식별됩니다.
- `callId`를 비우면 기본값 **`call-1`** 이 자동 적용되어 기존 시나리오와 호환됩니다.
- `MuteTransfer`는 `primaryCallId`(기존 통화)와 `consultCallId`(상담 통화)를 함께 사용합니다.
- REFER 진행 상태는 별도 `NOTIFY` Event 노드 대신 실행 로그로 기록됩니다.
- `Answer`, `Release`, `Hold`, `Retrieve`의 경우 향후 validation은 “어떤 그래프 문맥 뒤에 오는가”를 더 중요하게 다루며, 개별 Properties 입력은 최소화합니다.

## 오디오 파일 요구사항

PlayAudio와 Ringing early media에서 사용하는 오디오 파일은 다음 형식을 준수해야 합니다:

| 항목 | 요구사항 |
|------|---------|
| 포맷 | WAV (PCM) 또는 raw PCM (`.pcm`) |
| 샘플레이트 | **8000 Hz (8kHz)** |
| 채널 | **모노 (1 채널)** |
| 오디오 포맷 | PCM (비압축) |
| 비트 깊이 | 16-bit |

WAV는 헤더를 읽어 8kHz mono PCM 여부를 검증합니다. raw `.pcm`은 헤더가 없으므로 8kHz mono signed 16-bit little-endian PCM으로 취급하며, 파일 크기는 20ms 프레임 단위인 320바이트의 배수여야 합니다.

### WAV 파일 변환 방법

기존 오디오 파일을 요구 형식으로 변환하려면 `ffmpeg`을 사용합니다:

```bash
ffmpeg -i input.mp3 -ar 8000 -ac 1 -acodec pcm_s16le output.wav
```

- `-ar 8000`: 샘플레이트를 8kHz로 변환
- `-ac 1`: 모노 채널로 변환
- `-acodec pcm_s16le`: 16-bit PCM 코덱 사용

### 형식 불일치 시 동작

- **샘플레이트 불일치**: 파일 선택 시 검증 실패, 노드에서 사용 불가
- **스테레오 파일**: 검증 실패, 모노로 변환 필요
- **비 PCM 포맷**: 검증 실패 (MP3, AAC 등 직접 사용 불가)
- **raw PCM 크기 불일치**: 320바이트 단위가 아니면 검증 실패

> TeleFlow는 파일 선택 시 WAV 헤더 또는 raw PCM 프레임 크기를 검증하여 부적합한 파일을 사전에 차단합니다.

## 코덱 선택 가이드

SIP Instance 노드에서 사용할 오디오 코덱을 설정할 수 있습니다.

### 지원 코덱

| 코덱 | 정식 명칭 | 설명 | 권장 사용 환경 |
|------|----------|------|---------------|
| **PCMU** | G.711 μ-law | 북미 표준 코덱 | 북미 SIP 서버, 가장 높은 호환성 |
| **PCMA** | G.711 A-law | 유럽/아시아 표준 코덱 | 유럽/아시아 SIP 서버 |

### 코덱 우선순위

- 코덱 목록의 순서가 SDP 협상 시 우선순위를 결정합니다
- 첫 번째 코덱이 가장 높은 우선순위로 제안됩니다
- 상대방이 첫 번째 코덱을 지원하지 않으면 두 번째 코덱으로 폴백합니다

### telephone-event

- DTMF 전송을 위한 `telephone-event` 코덱은 항상 자동으로 추가됩니다
- 별도 설정 없이 RFC 2833 기반 DTMF가 지원됩니다

### 기본 설정

코덱을 설정하지 않으면 `[PCMU, PCMA]` 기본값이 적용됩니다. 대부분의 SIP 서버와 호환됩니다.

## DTMF 사용 예시

### 예시 1: IVR 메뉴 탐색

ARS/IVR 시스템에 전화를 걸어 메뉴를 탐색하는 시나리오:

```
[Instance A] ─── MakeCall(sip:ivr@pbx.local) ─── TIMEOUT(2000ms) ─── SendDTMF("1")
                                                  (안내 멘트 대기)     (메뉴 1 선택)
```

1. `MakeCall`로 IVR 시스템에 전화
2. `TIMEOUT`으로 안내 멘트 재생 시간 대기 (2초)
3. `SendDTMF`로 메뉴 번호 "1" 전송

### 예시 2: DTMF 수신 및 분기

외부에서 걸려온 전화의 DTMF 입력에 따라 다른 동작을 수행하는 시나리오:

```
[Instance B] ─── INCOMING ─── Answer ─── PlayAudio(welcome.wav)
                                              │
                                         DTMFReceived(expectedDigit: "1")
                                         ┌────┴────┐
                                      success    failure(timeout)
                                         │           │
                                    PlayAudio    PlayAudio
                                   (option1.wav) (retry.wav)
```

1. `INCOMING`으로 수신 통화 대기 (`Any caller` 또는 특정 caller number filter)
2. `Answer`로 통화 응답
3. `PlayAudio`로 안내 멘트 재생
4. `DTMFReceived`로 digit "1" 수신 대기
   - 성공: option1.wav 재생
   - 타임아웃: retry.wav 재생 (failure 분기)

### SendDTMF 속성

| 속성 | 설명 | 기본값 |
|------|------|--------|
| `digits` | 전송할 DTMF 문자열 (0-9, *, #, A-D) | — (필수) |
| `intervalMs` | digit 간 전송 간격 (밀리초) | 100ms |

### DTMFReceived 속성

| 속성 | 설명 | 기본값 |
|------|------|--------|
| `expectedDigit` | 대기할 특정 digit (빈 값이면 아무 digit) | "" (아무 digit) |
| `timeout` | 수신 대기 시간 (밀리초) | 10000ms (10초) |

## 프로젝트 구조

```
teleflow/
├── Taskfile.yml            # Wails v3 task 진입점
├── VERSION                 # desktop/CLI 공통 릴리스 버전
├── apps/
│   ├── cli/                # TeleFlow CLI entrypoint
│   ├── desktop/
│   │   ├── app.go          # Wails service wiring
│   │   ├── main.go         # Wails desktop entrypoint
│   │   ├── build/          # Wails v3 dev/build metadata and icons
│   │   └── frontend/
│   │       └── src/
│   │           ├── features/
│   │           │   ├── scenario/   # 시나리오 API + 트리 + builder UI
│   │           │   ├── execution/  # 실행 로그/타임라인/툴바
│   │           │   └── settings/   # 설정 화면
│   │           ├── layouts/        # flow/settings 레이아웃
│   │           └── routes/         # TanStack Router 파일 라우트
│   └── web/                # 제품/판매/다운로드 웹 surface 자리
├── internal/
│   ├── binding/            # Wails Go↔Frontend 바인딩
│   ├── engine/             # SIP 시나리오 실행 엔진
│   ├── scenario/           # 시나리오 저장소 (SQLite)
│   └── update/             # 업데이트 매니페스트 확인 및 저장
└── tools/
    └── local-sip-server/   # 로컬 SIP 테스트 서버
```

## 라이선스

MIT License
