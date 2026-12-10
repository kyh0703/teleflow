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
- **DTMF 송수신**: RTP `telephone-event`, G.711 인밴드, SIP INFO 방식 선택
- **코덱 설정**: PCMU/PCMA 코덱 선택 및 우선순위 설정
- **시나리오 저장/로드**: SQLite 기반 시나리오 영구 저장

## 기술 스택

| 구분 | 기술 |
|------|------|
| Framework | [Wails 3.1.0](https://github.com/wailsapp/wails/releases/tag/v3.1.0) (Go + Web Frontend) |
| Backend | Go 1.26+ (권장 툴체인 `go1.26.10`) |
| Frontend | React + TypeScript + [XYFlow](https://reactflow.dev) + Tailwind CSS |
| SIP Engine | [diago](https://github.com/emiago/diago) (SIP UA library) |
| Database | SQLite ([modernc.org/sqlite](https://pkg.go.dev/modernc.org/sqlite)) |
| 지원 플랫폼 | Linux, Windows, macOS |

Diago는 `v0.42.2` 소스를 `third_party/diago`에 고정합니다. TeleFlow는 이 버전에 추가한 `MediaSession.RTPReadSocket`으로 오디오 검증 전에 UDP 수신 큐를 확인합니다. 원본 라이선스는 `third_party/diago/LICENSE.txt`에 있습니다.

## 사전 요구사항

- Go 1.26 이상. 자동 툴체인 다운로드가 꺼져 있다면 Go 1.26.10 이상을 설치합니다.
- Node.js 18 이상 + npm
- [Task](https://taskfile.dev/). `task build`와 `task dev`는 Wails CLI 3.1.0을 사용합니다.
- Linux: `build-essential`, `pkg-config`, `libgtk-4-dev`, `libwebkitgtk-6.0-dev` 패키지(Debian/Ubuntu 기준).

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

## GUI·CLI에서 SIP 회귀 테스트

설치 후 시나리오 목록의 **기본 SIP 점검**을 열면 준비된 일곱 항목을 한 번에 실행할 수 있습니다. 기본 통화·양방향 음성, DTMF 세 방식(RTP·인밴드·SIP INFO), PRACK, 보류·복귀, 통화 전환을 포함합니다. 검증 규칙과 테스트 음원이 함께 제공되며 외부 PBX·계정·음원 선택이 필요하지 않습니다. **스위트 실행**을 눌러야 통화가 시작되고, 모든 통화는 로컬에서 이루어집니다.

기본 시나리오는 한 번만 추가됩니다. 일반 시나리오처럼 편집하거나 삭제할 수 있으며, 앱을 다시 실행해도 편집한 내용을 덮어쓰거나 삭제한 항목을 다시 만들지 않습니다.

외부 PBX나 개별 목적지를 추가한 시나리오는 **기본 SIP 점검**에서 발신 전에 차단됩니다. 검토 후 외부에서 실행하려면 **일반 테스트 스위트**에 직접 추가하세요.

데스크톱에서 **새 시나리오 → 시나리오 유형**으로 빈 플로우 또는 다음 템플릿을 선택합니다. 생성한 플로우는 일반 시나리오처럼 편집·저장할 수 있고, CLI에서도 같은 시나리오 ID로 실행할 수 있습니다.

| 템플릿 | 준비 | 검증 |
| --- | --- | --- |
| 로컬 DTMF 데모 | 외부 PBX 불필요. DTMF 방식을 선택하고 실행합니다. | `127.0.0.1`에서 두 SIP 종단이 실제로 연결되고 `1`과 `#`을 주고받은 뒤 종료됩니다. |
| 로컬 통화 전환 | 외부 PBX 불필요. 무음이 아닌 1초 이상의 WAV 또는 PCM 파일을 지정합니다. | 내선 100의 통화를 200이 300으로 넘깁니다. **SIP 테스트**에 `TRANSFER transferor VIA peer TO target NUMBER 300`을 입력하면 실제 연결·오디오·기존 통화 종료를 확인합니다. |
| 로컬 보류·복귀 | 외부 PBX 불필요. 무음이 아닌 1초 이상의 WAV 또는 PCM 파일을 지정합니다. | 내선 100이 통화를 보류한 뒤 복귀합니다. **SIP 테스트**에 `LINK caller -> receiver BY TOKEN TO 200 RESUME-AUDIO <= 1500ms`를 입력하면 양쪽의 오디오 회복을 확인합니다. |
| 로컬 PRACK | 외부 PBX나 음원 불필요. **SIP 테스트**에 `PRACK RX INVITE=180 ON caller`와 `PRACK TX INVITE=180 ON receiver`를 입력합니다. | 내선 200이 신뢰성 있는 180을 보내고, 내선 100이 올바른 `RAck`로 확인한 뒤 통화를 연결합니다. |
| 로컬 세션 갱신 | 외부 PBX 불필요. 발신 제안 간격과 수신 최소 간격을 초 단위로 설정합니다(기본 90초). | **SIP 테스트**에서 `SESSION TX INVITE ON caller`를 쓰면 첫 갱신을, `SESSION RX INVITE ON receiver EXPIRES`와 갱신 생략 옵션을 쓰면 만료 종료를 검증합니다. |
| IVR 내선 착신 검증 | 테스트용 PBX 주소, IVR 번호, 발신 번호, 전용 수신 내선, 메뉴 숫자를 입력합니다. 내선 등록에 인증이 필요하면 인증 정보도 입력합니다. | 메뉴 숫자를 전송하기 시작한 뒤 지정 내선으로 도착한 INVITE를 확인합니다. 기본 안내 대기 단계는 1초이며 IVR 안내에 맞춰 조정합니다. PBX에서 발신 IP의 트렁크 연결을 허용해야 하고, 수신 쪽이 끊은 뒤 PBX가 발신 쪽도 해제해야 전체 실행이 완료됩니다. |
| 통화 중 우회 | PBX의 통화 중 전달을 설정하고 기본·대체 내선을 입력합니다. | 기본 내선이 `486 Busy Here`를 보내고, 그 뒤 지정한 대체 내선이 착신·응답하는지 확인합니다. |
| 무응답 우회 | PBX의 무응답 전달을 설정하고 기본·대체 내선과 최소 벨 울림 시간을 지정합니다. | 기본 내선은 `180 Ringing`만 보내고 응답하지 않습니다. PBX가 기본 내선의 통화를 취소하고, 설정한 최소 시간이 지난 뒤 대체 내선에 착신해야 통과합니다. |
| 트렁크 부하 테스트 | 권한이 있는 테스트 PBX와 목적지를 지정합니다. 기본값은 2 CPS·동시 2통화·총 10통화입니다. | `Trunk Pool`이 발신을 조절합니다. **SIP 테스트 → 실시간 모니터**에서 부하 그래프를 확인할 수 있습니다. |

템플릿 생성은 전화를 걸지 않습니다. 그래프를 검토하고 **실행** 또는 **SIP 테스트**를 선택해야 발신합니다.

RTP DTMF 모드에서는 SDP에서 협상한 `telephone-event/8000` 페이로드 번호를 송신·수신에 적용합니다. 협상되지 않으면 기본 번호로 강제 송신하거나 다른 방식으로 바꾸지 않고 해당 스텝을 실패 처리합니다. 인밴드와 SIP INFO는 기존처럼 별도로 선택합니다.

### SIP TLS와 SRTP

**PBX 설정 → 전송: TLS**에서 PBX 주소와 이 앱의 수신용 PEM 인증서·개인 키 파일 경로를 입력합니다. 포트를 비우면 `5061`을 사용합니다. 서버 인증서의 이름은 기본적으로 PBX 주소와 대조하며, IP로 접속하되 인증서에 DNS 이름이 들어 있는 경우 **PBX 인증서 이름**을 설정할 수 있습니다. 운영체제 신뢰 저장소를 기본으로 사용하고, 사설 PBX라면 **신뢰할 CA 경로**를 지정할 수 있습니다. 인증서 검증을 끄거나 UDP/TCP로 자동 전환하지 않습니다.

**SRTP(SDES) 사용 필수**를 켜면 TLS로 키를 교환하고 오디오 SDP에서 `RTP/SAVP`와 `AES_CM_128_HMAC_SHA1_80`을 요구합니다. 평문 RTP를 제안하거나 지원되는 SDES 키가 없으면 통화를 실패 처리합니다. DTLS-SRTP는 이 옵션에 포함되지 않습니다. SIP 원문 보기에서 SDES 키를 가리고, 설정에는 PEM 내용이 아닌 파일 경로만 저장합니다.

PBX 프로필을 시나리오의 시작 노드에 연결한 뒤 저장합니다. 테스트 묶음에서 저장된 TLS/SRTP 설정이 현재 프로필과 다르면, 시나리오를 다시 저장하기 전까지 발신하지 않습니다.

데스크톱 앱에서 시나리오를 열고 캔버스 상단의 **SIP 테스트**를 누릅니다. `REGISTER=200` 같은 조건을 한 줄에 하나씩 입력하고 **테스트 실행**을 누르면, 시나리오를 저장한 뒤 실행합니다. 결과에서 각 검증 조건을 펼치면 실제 SIP 응답, 시각, Call-ID를 확인할 수 있습니다.

테스트가 끝나거나 중지되면 TeleFlow가 등록한 SIP Contact만 해제합니다. 같은 내선을 공유하는 다른 단말의 등록은 해제하지 않습니다.

같은 조건을 CLI에 넘겨 GUI를 띄우지 않고 CI에서 실행할 수 있습니다.

```bash
task cli:build
./bin/teleflow list
./bin/teleflow run <scenario-id> --timeout 30s \
  --expect-response REGISTER=200 --expect-response INVITE=200 \
  --gate 'asr>=99,p95<=300' \
  --report-json sip-result.json --junit sip-result.xml --report-html sip-result.html
```

- `--expect-response METHOD=CODE`는 여러 번 지정할 수 있습니다. 시나리오가 완료되고 각 조건에 해당하는 수신 응답이 한 번 이상 관찰되면 통과합니다. 발신 응답은 세지 않습니다. 여러 통화를 실행해도 전체 실행 기준이며, 통화별 합격 판정이나 응답 순서 검증은 아닙니다.
- `--gate`와 화면의 **지표 기준**은 같은 형식입니다. `asr>=99`는 최초 발신 INVITE의 응답률(%), `p95<=300`은 매칭된 발신 SIP 요청에서 첫 최종 응답까지의 p95(ms)입니다. 인증 재시도·재전송·re-INVITE를 새 통화로 세지 않습니다. 측정값이 없는 기준은 실패합니다.
- 기대한 코드를 받지 못하면 해당 메서드에서 관찰한 코드(또는 응답이 없었다는 사실)를 보여줍니다. `--report-html`로 만든 리포트는 브라우저에서 오프라인으로 열 수 있습니다. 검증 조건을 누르면 해당 메서드의 최초 발신 요청과 수신 응답 코드별 최초 관찰로 이동합니다. 전체 트레이스가 아니라 표본이며, 패킷 원문·인증 헤더·SDP 본문은 저장하지 않습니다.
- 리포트 파일은 기존 파일을 덮어쓰지 않습니다. `--json`은 기존 실행 이벤트 스트림을 유지하고 마지막에 `scenario:verdict` 이벤트를 추가합니다.
- 종료 코드는 `0` 통과, `1` 조건 불충족·실행 실패·출력 오류, `2` 잘못된 인자, `124` 실행 시간 초과, `130` 사용자 중단입니다.

### 통화별 SIP 순서·시간 검증

**기대하는 SIP 응답** 입력란(개별 테스트 또는 테스트 묶음)에 `CALL`로 시작하는 조건을 한 줄에 하나씩 추가합니다.

```text
CALL TX INVITE -> RX INVITE=180 -> RX INVITE=200 <= 1500ms -> TX ACK
```

- `TX`는 TeleFlow에서 보낸 메시지, `RX`는 받은 메시지입니다. `INVITE`처럼 코드 없이 쓰면 요청, `INVITE=180`처럼 쓰면 응답입니다.
- `TX INVITE` 또는 `RX INVITE`로 시작하며 나머지 필수 단계는 순서대로 관찰되어야 합니다. `<= 1500ms`는 **직전 필수 단계부터**의 제한입니다. 예시에서는 `180`부터 `200`까지 최대 1.5초입니다.
- 시작 방향이 일치하는 모든 SIP 통화 구간을 인스턴스와 Call-ID로 나눠 판정합니다. 다른 통화의 응답을 합쳐 통과하지 않으며, 통화가 없거나 필수 단계가 빠지면 실패합니다. PBX가 별도 Call-ID로 만든 발신·착신 구간은 서로 다른 조건으로 검증합니다.
- 발신 INVITE가 여러 분기로 전달되면 각 분기를 독립적으로 확인합니다. 한 분기가 모든 필수 단계를 충족하면 그 통화가 통과하지만, 서로 다른 분기의 응답을 합치지는 않습니다.
- 결과에는 통과한 통화 수와 실패한 통화의 Call-ID·단계·실패 사유가 표시됩니다. 시간 초과는 실측값과 제한값을 함께 표시합니다. 실패 예시는 조건마다 최대 10건을 보존합니다.
- CLI에서는 `--expect-call 'TX INVITE -> RX INVITE=200 <= 1500ms -> TX ACK'`를 사용합니다. HTTP의 `expectCalls` 배열에도 같은 문자열을 전달할 수 있습니다.

### SDP·Early Media 검증

```text
CALL TX INVITE -> RX INVITE=183 SDP=PCMU -> RX EARLY-RTP=PCMU <= 500ms
CALL TX INVITE -> RX INVITE=183 SDP=PCMU -> RX EARLY-AUDIO=PCMU <= 500ms
```

- `SDP`는 해당 INVITE 요청 또는 응답에 활성 오디오 SDP가 있는지 검사합니다. `SDP=PCMU`는 활성 오디오에 `PCMU`가 광고되어야 통과합니다.
- `RX EARLY-RTP`는 발신 통화에서 처음 받은 SDP 포함 `183`의 협상된 상대 RTP 주소에서 최종 응답 전에 받은 오디오 RTP를 검사합니다. `EARLY-RTP=PCMU`는 실제 수신 페이로드의 협상 코덱까지 확인합니다. 전화 이벤트와 컴포트 노이즈는 오디오 RTP로 세지 않습니다.
- `RX EARLY-AUDIO=PCMU` 또는 `=PCMA`는 디지털 무음 코드가 아닌 G.711 샘플을 요구합니다. 음성 인식이나 청취 품질 점수는 아닙니다. `183`만 수신, 활성 SDP 없음, 미협상 RTP, 무음, 제한 초과를 구분합니다.
- `EARLY-RTP`와 `EARLY-AUDIO`는 `RX INVITE=183 SDP` 단계 직후의 마지막 검증 단계로 사용합니다. 시간 제한은 SIP 엔진이 `183`을 처리한 시점부터 RTP를 읽을 때까지입니다.

### 발신·착신 연결 검증

테스트의 **기대하는 SIP 응답** 입력란에 아래처럼 `LINK` 조건을 추가합니다. 큰따옴표 안에는 시작 노드의 SIP 인스턴스 표시 이름이나 ID를 입력합니다.

```text
LINK "Caller A" -> "Receiver B" BY TOKEN TO 4002 <= 1500ms
```

- `BY TOKEN`: TeleFlow가 발신 INVITE에 생성한 `X-TeleFlow-Correlation-ID`를 PBX의 착신 INVITE에도 그대로 전달해야 합니다. 양쪽 Call-ID가 달라도 연결해서 검증할 수 있습니다.
- `BY CALL-ID`: 프록시처럼 발신과 착신에서 Call-ID가 유지될 때 사용합니다. `BY ANI`: PBX가 SIP `From`의 번호를 유지하고 실행 중 발신 번호가 통화마다 고유할 때만 사용합니다.
- `TO 4002`는 착신 INVITE의 Request-URI 사용자, `<= 1500ms`는 발신 INVITE부터 착신 INVITE까지의 제한입니다. 둘 다 생략할 수 있습니다. 다른 인스턴스나 번호로 착신하면 실패하고, 식별값이 없거나 여러 통화에 중복되면 판정 불가 사유와 함께 실패합니다.
- 결과와 개별 HTML 리포트에서 두 Call-ID·착신 번호·경과 시간을 확인할 수 있습니다. 확인된 연결 예시는 규칙당 최대 10개입니다. 이 규칙은 착신을 확인하며, 상대 응답까지 확인하려면 `CALL RX INVITE -> TX INVITE=200 -> RX ACK`를 함께 사용합니다.
- CLI에서는 `--expect-link '"Caller A" -> "Receiver B" BY TOKEN TO 4002 <= 1500ms'`를 사용합니다. HTTP `expectResponses`에는 `LINK`를 포함한 전체 규칙을 넣습니다.

### 발신번호·착신전환 SIP 헤더 검증

**통화 중 우회** 템플릿에서 PBX가 `4001`을 `4002`로 전달하고 `History-Info`를 남겨야 한다면, **SIP 테스트**에 아래 `LINK`를 한 줄로 입력합니다. 각 검증을 `;`로 구분합니다.

```text
LINK caller-trunk -> backup-phone BY TOKEN TO 4002 WHERE RX HISTORY-INFO FIRST 4001; RX P-ASSERTED-IDENTITY = +8220000
```

- `TX`와 `RX`는 `LINK`로 연결한 발신·착신 다이얼로그의 최초 INVITE입니다. 인증 후 재시도하면 `2xx`와 일치한 INVITE 트랜잭션을 검증하고, 성공 응답이 없으면 가장 높은 CSeq의 유일한 요청을 검증합니다. 한쪽만 검사하더라도 양쪽 요청의 상관관계가 확인돼야 합니다. 선택된 재시도의 상관관계 ID나 `BY ANI`의 발신 번호가 달라졌거나, 재전송 값이 일치하지 않아 어느 요청인지 판정할 수 없으면 실패합니다.
- `REQUEST-URI`, `FROM`, `P-ASSERTED-IDENTITY`, `HISTORY-INFO`, `DIVERSION`에서 SIP/SIPS/tel 주소의 사용자 부분만 비교합니다. 예를 들어 `4001`과 `14001`은 다릅니다. `PRIVACY`는 소문자로 정규화한 토큰을 비교합니다. SDP나 SIP 헤더를 수정하지 않습니다.
- `=`는 추출한 모든 값이 지정값과 같아야 통과합니다. `HAS`는 값 하나가 정확히 일치하면 통과합니다. `FIRST`는 `HISTORY-INFO`나 `DIVERSION`에 기록된 첫 항목을 검사합니다. `History-Info`에는 RFC 7044의 `index`가 필요합니다.
- `PRESENT`는 유효한 값이, `ABSENT`는 필드가 실제로 없어야 통과합니다. `RX … SAME`은 같은 필드의 TX 값과 비교하며, `PRIVACY`만 토큰 순서를 무시합니다. 미기록·잘못된 형식·기대 불일치가 서로 다른 결과로 표시됩니다.
- `PAI`와 `Privacy`는 해당 네트워크 경계의 정책에 맞춰 설정하세요. 예를 들어 `RX PRIVACY HAS id` 또는 `RX P-ASSERTED-IDENTITY ABSENT`를 사용합니다. 리포트에는 검증한 사용자 값과 토큰만 기록되므로 전용 테스트 번호를 쓰세요. [RFC 3325](https://www.rfc-editor.org/rfc/rfc3325) · [RFC 7044](https://www.rfc-editor.org/rfc/rfc7044)
- CLI에서는 `--expect-link 'caller-trunk -> backup-phone BY TOKEN TO 4002 WHERE RX HISTORY-INFO FIRST 4001'`을 사용합니다. HTTP `expectResponses`에는 `LINK`를 포함한 전체 규칙을 넣습니다.

### 연결 후 양방향 오디오 검증

```text
LINK "Caller A" -> "Receiver B" BY TOKEN TO 4002 <= 1500ms AUDIO
```

- 양쪽 시작 노드에서 연결이 확인된 뒤 **Play Audio**를 실행하고 두 노드 모두 **Measure inbound RTP**를 켭니다. 양쪽에서 재생할 G.711 호환 음원(WAV/PCM)을 지정하고 재생 구간을 겹치게 설정합니다. 다른 쪽에서 이미 미디어를 보내고 있다면 **Timeout → Measure inbound RTP**로 수신만 검증할 수 있습니다.
- `AUDIO`는 연결된 두 SIP 구간에서 **각각 한 측정 구간 안에 무음이 아닌 PCMU/PCMA RTP 패킷을 3개 이상 수신**해야 통과합니다. 협상된 상대 주소에서 받은 패킷만 세며, RTP 중복이나 DTMF는 오디오로 세지 않습니다. 연결 전 오디오가 섞이지 않도록 측정 시작 시 이미 수신 큐에 남아 있던 패킷도 제외합니다.
- 결과에 **발신 측 수신**과 **착신 측 수신**이 별도로 표시됩니다. 미측정, G.711 미협상, 패킷 없음, 무음, 표본 부족을 구분합니다. 이 검사는 각 방향의 오디오 존재를 확인하며 음성 내용 일치나 에코는 확인하지 않습니다. `<= 1500ms`는 기존처럼 SIP 착신 시간 제한입니다.

### NAT 프로필

**설정 → SIP → SIP 프로필 추가/편집 → NAT 설정**에서 지정합니다. 값을 비워 두면 기존 자동 설정을 유지합니다.

- **로컬 바인드 IP**는 이 컴퓨터가 실제로 쓰는 인터페이스입니다. 시작 노드에서 직접 지정한 로컬 IP가 있으면 우선하며, 로컬 SIP 포트는 시작 노드에서 설정합니다.
- **외부에 알릴 SIP IP/포트**는 SIP `Contact`와 `Via`에 넣을 주소입니다. 외부 포트를 생략하면 로컬 SIP 포트를 광고합니다. 외부 IP에는 바인딩하지 않습니다.
- **외부에 알릴 미디어 IP**는 SDP의 미디어 주소입니다. SIP 광고 IP와 별도로 설정할 수 있습니다. RTP 포트는 실제 바인딩 포트를 광고하므로 포트 포워딩을 쓴다면 그 포트가 해당 단말로 전달되어야 합니다.
- **대칭 RTP**는 기본적으로 끕니다. 켜면 SDP로 협상한 상대 IP에서 받은 연속적인 유효 오디오 RTP로 포트를 확인해 그 포트로도 송신합니다. 다른 IP나 RTCP 목적지는 학습하지 않습니다. **Measure inbound RTP**나 DTMF 수신처럼 실제 패킷을 읽는 스텝이 있어야 포트를 확인할 수 있습니다. 신뢰할 수 있는 시험망에서만 켜세요.

시작 노드에 프로필을 연결한 뒤 시나리오를 저장하세요. 프로필을 바꾸면 시나리오를 다시 저장한 이후의 실행부터 반영됩니다. 이 설정은 라우터의 포트 포워딩을 만들거나 NAT 매핑을 자동으로 유지하지 않습니다.

### NAT 뒤 착신·양방향 음성 검증

착신 단말은 NAT 뒤에서 **UDP 등록**을 켭니다. 발신 단말은 외부 경로에서 그 내선을 호출하도록 구성합니다. 두 단말을 기존 `LINK` 방식으로 연결합니다. `BY TOKEN`을 쓸 때는 PBX가 상관관계 헤더를 착신 쪽으로 전달해야 합니다.

```text
LINK caller -> receiver BY TOKEN TO 4200 NAT
```

- 발신 전에 착신 단말의 `REGISTER`와 같은 트랜잭션의 성공 응답이 있어야 합니다. 응답의 `received`/`rport`를 실제 로컬 송신 UDP 소켓과 비교합니다. `Via`와 `Contact`는 광고된 값이어서 참고용으로만 표시합니다. 로컬 소켓의 IP가 정해지지 않았다면 포트가 달라졌을 때만 주소 변환을 확인하며, 비교할 값이 없거나 차이를 확인하지 못하면 통과하지 않습니다.
- 같은 통화의 양쪽 `INVITE → 2xx → ACK`가 확인돼야 합니다. 착신이 안 된 경우와 착신 후 ACK까지 완료하지 못한 경우를 구분합니다.
- 양쪽에 **Play Audio → Measure inbound RTP**를 두고 재생 구간을 겹치게 합니다. 상대가 이미 음성을 보내는 쪽에는 **Timeout → Measure inbound RTP**도 쓸 수 있습니다. 각 방향에서 허용된 상대 주소·포트로부터 수신한 비무음 G.711 RTP가 한 측정 구간에 3개 이상이어야 통과합니다. 기본은 SDP 주소·포트이며, 대칭 RTP를 켠 경우에는 위 조건으로 확인한 포트를 사용할 수 있습니다. 허용되지 않은 소스의 패킷은 통과에 포함하지 않습니다.
- `NAT` 검증 규칙 자체는 목적지를 바꾸지 않으며, 어느 장비가 주소를 변환했는지 단정하지 않습니다. CLI에서는 `--expect-link 'caller -> receiver BY TOKEN TO 4200 NAT'`, HTTP에서는 `expectResponses`에 `LINK` 포함 전체 규칙을 사용합니다.

### 보류·복귀 후 오디오 회복 검증

```text
LINK "Caller" -> "Receiver" BY TOKEN TO 200 RESUME-AUDIO <= 1500ms
```

- 한쪽에 **Hold → Retrieve**, 다른 쪽에 **Held → Retrieved**를 배치합니다. 양쪽에서 복귀 후 **Play Audio → Measure inbound RTP**를 켜고 음원 재생 구간을 겹치게 설정합니다.
- 같은 통화의 양쪽에서 보류 SDP(예: `sendonly` / `recvonly`)와 그 뒤의 `sendrecv` / `sendrecv`를 **각각 re-INVITE의 2xx·ACK까지** 확인합니다. 보류를 반복하면 마지막으로 확인된 보류 이후의 복귀를 판정합니다.
- 각 방향에서 **해당 복귀 ACK 뒤에 시작한 측정 구간**의 무음이 아닌 PCMU/PCMA RTP 3개가 필요합니다. 보류 전이나 보류 중에 수신한 패킷은 복귀 증거에 포함하지 않습니다.
- `RESUME-AUDIO` 뒤의 `<= 1500ms`는 각 측의 복귀 ACK부터 세 번째 비무음 패킷까지의 제한이며 생략할 수 있습니다. 앞쪽에 둔 `<=`는 기존처럼 최초 INVITE 착신 시간 제한입니다. CLI에서는 동일한 조건을 `--expect-link`로 실행합니다.

### 통화 전환 후 실제 연결 검증

```text
TRANSFER "Agent B" VIA "Caller A" TO "Agent C" NUMBER 300
```

- 첫 번째 인스턴스는 `BlindTransfer` 또는 상담형 `MuteTransfer`로 REFER를 보냅니다. `VIA` 인스턴스는 기존 통화에서 REFER를 받아 `Transferred` 이후 새 통화를 사용합니다. `TO` 인스턴스는 새 INVITE를 받아 응답합니다.
- 검증은 **REFER 수락 → 최종 NOTIFY의 sipfrag → 지정 번호 INVITE 응답·ACK → 두 방향 오디오 → 기존 통화 BYE 응답**을 별도로 기록합니다. 상담형 전환은 원래 상담 통화를 가리키는 `Replaces`와 상담 구간 종료도 확인합니다. 시나리오 종료 시점의 자동 정리는 전환 성공 증거가 아닙니다.
- `VIA`와 `TO`의 새 통화에서 **Play Audio → Measure inbound RTP**를 켜고 PCMU/PCMA 재생 시간을 겹치게 설정합니다. 양쪽에서 무음이 아닌 RTP를 각각 3개 이상 받아야 통과합니다.
- PBX를 거칠 때는 REFER의 `Refer-To` URI 안에 있는 TeleFlow 식별값과 새 INVITE의 `X-TeleFlow-Correlation-ID`를 보존해야 합니다. 상담형은 `Replaces`의 Call-ID·태그도 보존되어야 합니다. 정보가 지워지거나 중복되면 다른 통화를 대신 연결해 통과시키지 않습니다.
- CLI에서는 `--expect-transfer '"Agent B" VIA "Caller A" TO "Agent C" NUMBER 300'`을 사용합니다. HTTP `expectResponses`에는 `TRANSFER`를 포함한 전체 규칙을 넣습니다.

### 링그룹 동시 착신과 나머지 분기 종료 검증

```text
RINGGROUP caller BY TOKEN WINNER desk-a TO 200 WITH desk-b TO 201 WITH desk-c TO 202 <= 500ms
```

- 테스트 PBX에서 링그룹 번호(예: `600`)가 지정된 모든 내선에 동시에 착신하도록 설정합니다. 발신쪽에서 `MakeCall → Connected`를, 각 내선에서 `Incoming → Ringing`을 실행합니다. 지정 승자는 다른 내선이 울릴 시간을 둔 뒤 `Answer`하고, 나머지는 `Disconnected`를 기다립니다.
- 모든 내선의 **실제 `180 Ringing`**이 승자의 응답보다 먼저 나와야 합니다. `<= 500ms`는 첫 내선과 마지막 내선의 180 사이 최대 간격이며 생략할 수 있습니다. 순차 착신, 누락, 오착신, 중복 분기는 성공으로 처리하지 않습니다.
- 승자의 **INVITE 2xx·ACK**와 발신자의 연결을 확인합니다. 나머지 분기는 **CANCEL·2xx 및 INVITE 487·ACK**로 종료되어야 합니다. 늦게 응답하는 경우를 검증하려면 해당 내선도 승자보다 늦게 `Answer`하도록 구성합니다. 이 분기는 **늦은 INVITE 2xx·ACK → 상대가 보낸 BYE·2xx**를 확인해야 통과합니다. 발신이나 승자 통화를 분기 정리가 끝날 때까지 유지하세요. 시나리오 자동 정리는 테스트 증거가 아닙니다.
- `WITH`를 반복해 내선을 추가합니다(승자 포함 최대 32개). 표시 이름에 공백이 있으면 큰따옴표로 묶습니다. `BY TOKEN`은 PBX가 모든 분기에 `X-TeleFlow-Correlation-ID`를 전달해야 합니다. `CALL-ID`는 프록시가 Call-ID를 유지할 때, `ANI`는 원 발신 번호가 유지되고 실행 내에서 고유할 때만 사용합니다.
- CLI에서는 `--expect-ringgroup 'caller BY TOKEN WINNER desk-a TO 200 WITH desk-b TO 201 WITH desk-c TO 202 <= 500ms'`를 사용합니다. HTTP `expectResponses`에는 `RINGGROUP`을 포함한 전체 규칙을 넣습니다.

### 신뢰성 있는 임시 응답과 PRACK 검증

```text
PRACK RX INVITE=180 ON caller <= 1000ms
PRACK TX INVITE=180 ON receiver <= 1000ms
```

- **로컬 PRACK** 템플릿은 실제 SIP `180`을 사용합니다. 다른 시나리오에서는 **Ringing**에 Early Media 음원을 지정하면 `INVITE=183`을 검증할 수 있습니다. `RX`와 `TX`는 임시 응답의 수신·송신 방향이며, `ON` 뒤에는 시작 노드 ID나 표시 이름을 넣습니다. `ON`을 생략하면 해당 방향으로 최초 INVITE에 참여한 모든 인스턴스가 대상입니다.
- `PRACK` 규칙을 실행하면 발신 INVITE에 `Supported: 100rel`을 추가합니다. TeleFlow 착신 측 **Ringing**은 상대 INVITE에 `100rel`이 있으면 신뢰성 있게 응답하고 올바른 PRACK을 받기 전에는 다음 스텝으로 넘어가지 않습니다.
- 같은 초기 다이얼로그의 `RSeq`, `RAck`의 RSeq·INVITE CSeq·메서드, 그리고 같은 PRACK 트랜잭션의 `2xx`가 맞아야 통과합니다. 임시 응답 재전송은 한 교환으로 묶어 횟수로 표시합니다. 다른 포크나 트랜잭션의 `200`은 증거가 아닙니다. `<=`는 임시 응답부터 PRACK의 최종 응답까지의 선택적 제한입니다.
- CLI에서는 `--expect-prack 'RX INVITE=183 ON caller <= 1000ms'`를 사용합니다. HTTP `expectResponses`에는 `PRACK`을 포함한 전체 규칙을 넣습니다. 검증 범위는 최초 INVITE입니다. Early Media의 SDP 제안은 최초 INVITE에 있어야 하며, PRACK에 새로운 SDP 제안을 싣는 흐름은 지원하지 않습니다. [RFC 3262](https://www.rfc-editor.org/rfc/rfc3262)

### 장시간 통화 세션 갱신 검증

```text
SESSION TX INVITE ON caller REFRESH UPDATE CYCLES 1 RETRY422
SESSION RX INVITE ON receiver EXPIRES
```

- **로컬 세션 갱신** 템플릿 또는 테스트할 PBX 시나리오를 사용합니다. `TX`/`RX`는 최초 INVITE의 발신/수신 방향이며, `ON`은 시작 노드 ID 또는 표시 이름입니다. 갱신을 검사할 때는 `EXPIRES` 없이, 만료를 검사할 때는 갱신 생략 옵션과 `EXPIRES`를 사용합니다.
- `Session-Expires`와 `refresher`를 확인한 뒤 같은 다이얼로그에서 협상된 쪽이 보낸 `UPDATE` 또는 re-INVITE가 마감 전에 `2xx`로 타이머를 다시 협상해야 합니다. re-INVITE의 `ACK`도 확인합니다. `REFRESH`는 기대하는 메서드이며 생략하면 두 메서드를 모두 허용합니다. TeleFlow는 상대가 `Allow: UPDATE`를 광고하면 `UPDATE`를, 아니면 re-INVITE를 사용합니다. `CYCLES` 기본값은 1입니다.
- 로컬에서 `422` 재협상을 확인하려면 수신 최소 간격을 발신 제안보다 높게 설정하고(예: 90초 / 120초) `RETRY422`를 붙입니다. 새 트랜잭션의 CSeq, `Session-Expires`, `Min-SE`가 올바르게 바뀌어야 통과합니다.
- `EXPIRES`는 성공한 갱신이 없고, 만료 시점 근처에 갱신 담당이 아닌 쪽에서 보낸 타이머 만료 사유의 `BYE`와 `2xx`가 확인돼야 통과합니다. 일반 끊기나 자동 정리는 만료 증거가 아닙니다.
- SIP 타이머의 최소값은 90초이며 일반적인 첫 갱신은 간격의 절반에 시작합니다. CLI에서는 충분한 `--timeout`을 지정하세요. 예: `--timeout 2m --expect-session 'TX INVITE ON caller'`. HTTP `expectResponses`에는 `SESSION`을 포함한 전체 규칙을 넣습니다. [RFC 4028](https://www.rfc-editor.org/rfc/rfc4028)

### 여러 시나리오 순차 실행

시나리오 목록의 **테스트 묶음**에서 템플릿으로 만든 시나리오나 직접 만든 시나리오를 선택합니다. 선택한 순서대로 실행되며, 각 항목의 기대 SIP 응답과 지표 기준을 따로 수정할 수 있습니다. 기본 기대 응답은 `INVITE=200`입니다.

이름을 입력하고 **묶음 저장**을 누르면 이 기기에 시나리오 순서, 기대 응답, 지표 기준이 저장됩니다. 앱을 다시 열어도 **저장된 테스트 묶음**에서 불러올 수 있습니다. 불러오기만으로는 발신하지 않으며, **실행**을 눌러야 시작합니다. 결과에서 **다시 실행**을 누르면 같은 조건으로 한 번 더 실행합니다. 묶음은 현재 저장된 시나리오를 사용하며, 삭제된 시나리오가 있으면 해당 항목을 빼기 전까지 실행하지 않습니다.

테스트 하나가 실패하거나 시작 오류가 나도 다음 항목은 계속 실행합니다. **중지**를 누르면 현재 실행을 멈추고 대기 항목은 실행하지 않습니다. 실행이 종료된 항목의 판정은 시나리오별 **SIP 테스트 → 이력**에서도 확인할 수 있습니다. 테스트 묶음은 시나리오를 병렬로 실행하지 않으며 각 시나리오의 Pool 설정을 그대로 사용합니다.

저장된 묶음의 **실행 비교**에서 최신 결과와 직전 결과를 나란히 봅니다. 두 실행을 직접 선택할 수 있으며, 시나리오별 판정·ASR·p95·RTP 손실·지터·MOS를 비교합니다. 시나리오 구성, 순서, 판정 조건이 다르면 표시합니다. 실행을 시작한 묶음의 요약은 중지된 실행을 포함해 최근 20건까지 이 기기에 저장합니다. 이름을 붙이지 않은 묶음은 비교 이력에 남지 않습니다.

비교할 두 실행을 고르고 **HTML 보고서 저장**을 누르면 오프라인에서 열 수 있는 파일을 저장합니다. 묶음 이름, 두 실행의 시각, 시나리오별 판정과 지표, 기대 SIP 응답과 지표 기준을 포함합니다. SIP 원문은 포함하지 않습니다.

### 테스트 이력 비교

데스크톱 **SIP 테스트 → 이력**에서 같은 시나리오의 두 실행을 선택할 수 있습니다. 기본값은 직전 실행과 가장 최근 실행입니다. 합격 여부와 ASR·p95·RTP 품질 등의 변화량을 표시하고, 실행에 사용한 시나리오나 합격 기준이 다르면 경고합니다. 미측정값은 변화량으로 계산하지 않습니다.

통과한 실행을 선택한 뒤 **선택 실행을 기준선으로 고정**하면 다음 비교에서 그 실행을 기준으로 사용합니다. 기준선은 시나리오별로 저장되며, 이전 결과 목록 첫 페이지에 없어도 불러옵니다. 다른 과거 실행과 비교하려면 **기준 실행** 목록에서 선택하고, 고정을 해제하면 직전 실행 기준으로 돌아갑니다.

데스크톱에서 종료된 테스트의 요약은 로컬 SQLite에 자동 저장됩니다. SIP 원문과 실시간 그래프는 저장하지 않습니다. CLI와 HTTP 실행은 기존처럼 각자의 리포트를 사용합니다. 시나리오를 삭제하면 그 시나리오의 테스트 이력도 삭제됩니다.

### 부하 설정과 RTP 품질

Phone Pool 또는 Trunk Pool을 시나리오에 연결하면 **SIP 테스트** 창에서 노드에 설정된 초당 발신(CPS), 최대 동시 통화, 총 발신 횟수를 실행 전에 확인할 수 있습니다.

Pool 테스트를 실행하면 **실시간 부하**에서 설정 CPS와 실측 시작률, 사용 중인 Pool 슬롯, 누적 실행 실패를 1초 간격 그래프로 확인할 수 있습니다. CPS는 초당 시작한 Pool 실행 수이며 SIP `INVITE` 패킷 수와는 다릅니다. 활성 슬롯에는 SIP 응답 대기와 후속 노드 실행도 포함됩니다. 여러 Pool이 있으면 하나를 선택해 볼 수 있고, 그래프는 테스트가 끝난 뒤에도 같은 창에 남습니다.

G.711 수신 품질을 보려면 `Answer` 또는 `Connected` 뒤의 **Timeout**에서 **Measure inbound RTP**를 켭니다. PBX 에코 테스트는 **Play Audio**에서 같은 옵션을 켜면 재생 중 돌아오는 RTP를 측정합니다. 한 번에 최대 60초를 측정하고 패킷 페이로드는 리포트에 저장하지 않습니다.

- **손실:** 수신이 확인된 시퀀스 구간에서 중복을 제외한 누락률입니다. 첫 패킷 이전이나 마지막 패킷 이후의 손실은 추정하지 않습니다.
- **지터:** [RFC 3550](https://www.rfc-editor.org/rfc/rfc3550#section-6.4.1)의 수신 간격 변화 추정값입니다. 여러 스트림이나 측정 구간에서는 각 구간에서 마지막으로 계산한 값 중 가장 높은 값을 표시합니다.
- **추정 MOS:** 최소 20개 오디오 패킷이 관측된 각 스트림의 G.711 손실 기반 [E-model](https://www.itu.int/rec/T-REC-G.107/en) 추정값 중 최저값입니다. 실제 청취 점수가 아니며 네트워크 지연이나 재생 버퍼는 반영하지 않습니다.

GUI, CLI, HTTP에서 `loss<=1,jitter<=30,mos>=4` 같은 기준을 사용할 수 있습니다. 각 지표는 해당 측정을 시도한 모든 구간에서 값이 있어야 통과합니다. 일부 구간이 무음이거나 표본이 부족하면 관찰된 값과 측정 가능/시도 구간 수(예: `1/2`)는 보여주되, 기준은 실패로 판정합니다.

### 값 파일(CSV)로 통화마다 다른 번호 쓰기

Phone Pool 또는 Trunk Pool의 속성에서 **값 파일 (CSV) → CSV 불러오기**로 표를 붙입니다. 첫 줄은 열 이름이고, 이후 한 줄이 통화 하나에 쓰입니다. 파일 내용은 시나리오에 함께 저장되므로 GUI, CLI, HTTP에서 같은 값으로 실행됩니다.

```csv
caller,number,pin
07012345678,600,1234
5000000+1,601,0000
```

- 이 Pool에서 시작하는 노드의 **발신 번호**(MakeCall·BlindTransfer), **DTMF 숫자**, **기대 숫자**와 Trunk Pool의 **Caller ANI**에 `{{number}}`처럼 열 이름을 씁니다. **수신·착신 번호**에는 동시 통화 수(`concurrencyCall`)가 1인 Pool에서만 사용할 수 있습니다. 대소문자는 구분하지 않습니다. **기대 숫자**는 치환 후에도 DTMF 문자 하나여야 합니다. 열 이름을 쓰는 Caller ANI는 수신 번호에 자동으로 상속되지 않으며, 수신 번호를 비워 두면 발신자 번호를 제한하지 않습니다.
- 통화 N은 N번째 행을 쓰고, 마지막 행 다음에는 처음 행으로 돌아갑니다. **각 행을 한 번만 사용**을 켜면 `MAX_CALL`이 더 커도 마지막 행까지만 발신합니다.
- `5000000+1`처럼 `숫자+숫자`로 쓴 값은 같은 행을 다시 쓸 때마다 증가합니다(`5000000`, `5000001`, …). `0099+1`은 앞자리 0을 유지합니다(`0099`, `0100`). `+14155551234`나 `555-1234`는 그대로 씁니다.
- 쉼표나 줄바꿈이 있는 값은 큰따옴표로 감싸고, 값 안의 큰따옴표는 `""`로 씁니다. 주석 줄은 지원하지 않으며 `#31#600`처럼 `#`로 시작하는 값도 그대로 사용합니다. 파일은 1 MB, 100,000행까지 사용할 수 있습니다.
- 실행 전에 모든 행을 검사합니다. 없는 열 이름, 값 파일이 없는 노드의 `{{…}}`, 빈 값, 번호·ANI에 다이얼 문자(숫자, 영문자, `+ * # . _ -`) 외의 값(`600@other.host`, `600;transport=tcp` 등), DTMF 칸에 0-9·`*`·`#`·A-D 외의 값이 하나라도 있으면 SIP를 보내지 않고 해당 행 번호와 이유를 알려 줍니다. 번호는 항상 Pool에 설정한 PBX로만 발신됩니다.
- 미리보기는 이름에 `pass`, `pwd`, `secret`, `token`이 들어간 열의 값을 숨깁니다.
- 아직 행마다 다른 계정으로 등록(REGISTER)하거나 INVITE 인증을 할 수는 없습니다. Phone Pool의 발신자는 DN 범위를 그대로 사용합니다.

### SIP·SDP 규격 검사

SIP 테스트는 통화 관련 메서드 `INVITE`, `ACK`, `BYE`, `CANCEL`, `REFER`, `NOTIFY`, `INFO`, `UPDATE`, `PRACK`, `REGISTER`의 요청·응답을 아래 규칙으로 검사합니다. 별도 설정은 필요하지 않습니다. TCP/TLS 수신 메시지는 sipgo가 재구성한 사본이므로 줄바꿈, 시작 줄 간격, `Content-Length`와 본문 길이의 일치 여부는 검사하지 않으며, 메시지 보기에도 재구성된 사본임을 표시합니다. 알려진 인스턴스 포트에서 파싱하지 못한 UDP 메시지도 문제로 기록합니다.

| 구분 | 검사 내용 |
| --- | --- |
| SIP ([RFC 3261](https://www.rfc-editor.org/rfc/rfc3261)) | 시작 줄, 필수 헤더(`Via`, `From`, `To`, `Call-ID`, `CSeq`, 요청의 `Max-Forwards`), 한 번만 있어야 하는 헤더의 중복, `Via` branch의 `z9hG4bK` 접두사, `From` tag와 100을 제외한 응답의 `To` tag, `CSeq` 메서드, `INVITE`와 그 2xx의 `Contact`, `Content-Length`·`Content-Type`, CRLF 줄바꿈 |
| SDP ([RFC 4566](https://www.rfc-editor.org/rfc/rfc4566)) | 첫 줄 `v=0`, `o=`·`s=`·`t=`, 세션 또는 미디어별 `c=`와 주소 종류, `m=` payload type 범위(0~127), 동적 payload type의 `a=rtpmap`, `m=`에 없는 payload type의 `a=rtpmap` |
| Offer/answer ([RFC 3264](https://www.rfc-editor.org/rfc/rfc3264)) | `m=` 줄 개수, offer와 answer의 공통 미디어 형식(코덱 이름 기준으로 비교하며 telephone-event와 CN은 제외), 방향(`sendonly`에는 `recvonly` 또는 `inactive`로 응답). answer의 추가 형식과 포트 0으로 거절한 미디어는 허용합니다. 응답의 late offer·183 offer에 대한 ACK·PRACK·UPDATE answer도 비교합니다. |

발견한 문제는 경고입니다. 같은 인스턴스·방향에서 원문이 동일한 재전송은 한 번만 셉니다. 루프백 통화는 발신·수신 양쪽 인스턴스에서 검사하므로 각 끝의 관측이 집계됩니다. 같은 문제 종류는 횟수로 합쳐 한 줄로 표시하고, 처음 발생한 값과 Call-ID·메시지를 남깁니다. 최대 100종류를 표시하며 생략된 종류 수도 알립니다. 데스크톱 결과에서는 Call-ID를 눌러 SIP 래더를 열고 메시지를 볼 수 있습니다. `Authorization`·`Proxy-Authorization` 값(여러 줄로 이어진 값 포함)과 SRTP 키는 가려서 저장합니다. 실행 이력과 CLI 출력, `serve`의 `POST /run` 응답, JSON·JUnit·HTML 보고서에는 SIP 원문을 넣지 않습니다. 실패한 `problems` 기준의 JUnit 항목에는 문제 상세를 첨부합니다.

문제가 있을 때 실행을 실패로 판정하려면 지표 기준이나 `--gate`에 `problems<=0`을 추가합니다. 검사한 메시지가 없으면 측정값이 없으므로 이 기준은 실패합니다.

### 로컬 HTTP 자동화

저장된 시나리오를 외부 스크립트에서 실행할 때는 `serve`를 사용합니다. `127.0.0.1`에만 열리며 요청에 `TELEFLOW_API_TOKEN`을 Bearer 토큰으로 전달해야 합니다. 강한 랜덤 토큰을 환경 변수로 주입한 뒤 실행합니다.

```bash
./bin/teleflow serve --port 9031
```

다른 터미널에서 같은 토큰과 실제 시나리오 ID를 사용합니다.

```bash
curl --fail-with-body -sS http://127.0.0.1:9031/run \
  -H "Authorization: Bearer $TELEFLOW_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"scenarioId":"<scenario-id>","expectResponses":["INVITE=200"],"gate":"asr>=99,p95<=300"}' \
  | jq -e '.passed == true'
```

`POST /run`은 테스트 완료를 기다려 JSON으로 판정과 측정값을 반환합니다. 완료된 테스트는 HTTP `200`이며 합격 여부는 `passed` 필드로 읽습니다. 인증 실패는 `401`, 다른 테스트가 실행 중이면 `409`, 실행을 시작하지 못하면 `422`, 요청의 실행 제한(30초)을 초과하면 `504`입니다. 이 API는 저장된 시나리오를 실행하며, 외부 네트워크 제어나 실행 이력을 제공하지 않습니다.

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
| **Answer** | 수신 통화 응답 (200 OK) | `answerTrigger`, `timeout`, `callId` |
| **Respond** | 수신 통화에 SIP response code 전송 | `responseCode`, `callId` |
| **Release** | 현재 dialog 종료 | 문맥 기반 |
| **Hold** | 특정 통화를 보류(sendonly) | 문맥 기반 |
| **Retrieve** | 보류한 통화를 재개(sendrecv) | 문맥 기반 |
| **BlindTransfer** | 현재 통화를 다른 번호로 직접 전환 | `number`, `callId` |
| **MuteTransfer** | 상담 통화 leg를 기준으로 Replaces REFER 전송 | `primaryCallId`, `consultCallId` |
| **PlayAudio** | WAV/raw PCM 파일 재생 | `callId`, `filePath` |
| **SendDTMF** | DTMF 전송 | `callId`, `digits`, `dtmfMode`, `intervalMs` |

- `MakeCall`과 `BlindTransfer`의 입력 모델은 SIP URI가 아니라 `number: string` 기준입니다.
- 여기서 `number`는 숫자형이 아니라 string field name이며, `4300`, `4300_1`처럼 `_`를 포함한 값도 허용합니다.
- `Respond`는 pending inbound dialog에만 사용하며, provisional `100-199` 또는 non-2xx final `300-699` response code만 허용합니다.
- `Answer`는 `200 OK` answer path 전용입니다. `Respond`로 `2xx`를 보내지는 않습니다.
- `Answer`, `Release`, `Hold`, `Retrieve`는 `Assigned SIP Number`와 그래프 위치로 대상 통화를 결정합니다. `Answer`의 응답 시점은 노드 안에서 선택합니다.
- 내부 SIP Instance DN 추천과 외부 번호 직접 입력은 같은 `number` 문자열 하나로 저장되는 것으로 정의합니다.
- 실행 시 `number`는 local DN 여부와 무관하게 source SIP Instance의 PBX 설정으로 outbound SIP URI를 구성합니다. PBX Host가 없으면 번호 기반 발신은 실패합니다.
- old scenario의 `targetUri` / `targetUser` / `targetHost`는 실행 호환성 fallback으로만 유지됩니다.

#### Answer 응답 시점

**Answer when**의 기본값은 **Auto**입니다. INVITE에 자동 응답 헤더가 없으면 바로 응답합니다. `Call-Info: <sip:pbx>;answer-after=N`처럼 지연이 있으면 `180 Ringing`을 보내고 기다리다가, 그 사이 `NOTIFY Event: talk`가 오면 바로 응답합니다. 지연이 **Timeout (ms)**(기본 10000ms)보다 길면 제한 시간에 응답하고, 헤더 형식이 잘못되었으면 경고를 남기고 바로 응답합니다. Auto는 실패 분기로 가지 않습니다. 자동 응답 헤더를 무시하고 항상 바로 응답하려면 **Immediately**를 고릅니다.

**On NOTIFY Event: talk (3PCC remote answer)**는 교환기가 원격 응답을 지시할 때까지 기다립니다. `180 Ringing`을 아직 보내지 않았다면 먼저 보내며, `Event: talk`는 대소문자와 매개변수를 무시합니다. NOTIFY에 `200 OK`를 보낸 뒤 INVITE에 `200 OK`를 보내고 ACK를 받습니다. Call-ID가 일치하는 통화를 우선하고, 대화 밖 NOTIFY는 해당 인스턴스에서 기다리는 통화가 하나일 때만 받습니다. 대상이 없거나 여러 통화라 모호하면 `481`로 거절합니다. 수신 NOTIFY와 `200 OK`, 180부터 응답까지 걸린 시간은 타임라인에서 확인할 수 있습니다.

**When INVITE requests auto-answer**는 `Call-Info: <sip:pbx>;answer-after=N`(초), `Alert-Info`의 `auto-answer` 또는 `info=alert-autoanswer`, `Answer-Mode: Auto`를 확인합니다. 지정된 시간이 지나면 응답하고, 지연 숫자가 없는 자동 응답 표시는 즉시 응답합니다. 두 대기 모드는 **Timeout (ms)**(기본 10000ms)으로 제한합니다. 신호가 오지 않거나 통화가 취소된 경우, 자동 응답 헤더가 없거나 지연이 제한 시간을 넘는 경우에는 응답하지 않고 실패 분기로 진행합니다.


### 3. Event 노드 (노란색)

SIP 통화에서 특정 이벤트를 대기합니다.

| Event | 설명 | 주요 속성 |
|-------|------|----------|
| **INCOMING** | 수신 통화 대기 | `callId`, `timeout`, optional `matchMode`, optional `number` |
| **DISCONNECTED** | 상대방 통화 종료 대기 | `callId`, `timeout` |
| **RINGING** | 180 Ringing 수신 대기 | `callId` |
| **HELD / RETRIEVED / TRANSFERRED** | SIP 상태 변화 대기 | `callId`, `timeout` |
| **TIMEOUT** | 지정 시간만큼 대기 (딜레이) | `timeout` |
| **DTMFReceived** | DTMF 수신 대기 | `callId`, `expectedDigit`, `dtmfMode`, `timeout` |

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
- 기존 시나리오의 기본값은 RTP `telephone-event`(RFC 2833/4733 방식)입니다.

### 기본 설정

코덱을 설정하지 않으면 `[PCMU, PCMA]` 기본값이 적용됩니다. 대부분의 SIP 서버와 호환됩니다.

## DTMF 사용 예시

`SendDTMF`와 `DtmfReceived` 노드에서 **Transport**를 선택합니다. 시나리오 JSON의 `dtmfMode`에도 같은 값이 적용되므로 GUI와 CLI에서 동일하게 실행됩니다.

| 선택 | `dtmfMode` | 동작 |
| --- | --- | --- |
| RTP telephone-event | `rtp` 또는 생략 | 오디오에 톤을 섞지 않고 RTP 전화 이벤트로 보냅니다. |
| In-band audio (G.711) | `inband` | PCMU/PCMA로 협상된 통화 오디오에 톤을 생성하거나 수신 대기 중 오디오에서 검출합니다. |
| SIP INFO | `sip-info` | 연결된 SIP 다이얼로그에서 `application/dtmf-relay`로 전송합니다. 수신은 `application/dtmf-relay`와 `application/dtmf`를 받습니다. |

전송 전에 `Connected` 또는 `Answer`로 통화가 연결되었는지 확인하세요. 수신 노드에서 **Expected digit**을 비우면 해당 방식의 첫 DTMF를 받고, 값을 지정하면 일치하는 입력을 기다립니다.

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
