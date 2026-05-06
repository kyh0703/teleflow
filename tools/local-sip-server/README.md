# Local SIP Test Server

이 디렉터리는 TeleFlow 수동 검증용 로컬 SIP 서버를 제공합니다. 앱 코드와 분리된 runtime asset이며, Docker Compose로 독립 실행됩니다.

## What It Provides

- Asterisk 기반 로컬 SIP registrar / PBX
- SIP Pool 성능 테스트용 계정 `1000`-`1999` 1000개
- Docker image build 시 Asterisk 계정 config로 반영되는 계정 목록 `sip-pool-accounts.csv`
- PBX 경유 테스트용 helper extension
  - `600`: `Echo()`로 미디어 왕복 확인
  - `700`: 등록된 `1001`로 라우팅
  - `701`: 등록된 `1000`로 라우팅
  - `702`: 등록된 `1002`로 라우팅

## Start

`docker compose`가 `unknown command`로 실패하면, Compose v2 플러그인이 아니라 standalone `docker-compose`만 설치된 환경입니다. 그런 경우 아래 `docker-compose` 예시를 사용하세요.

```bash
docker compose -f tools/local-sip-server/compose.yml up -d --build
docker compose -f tools/local-sip-server/compose.yml ps
```

```bash
docker-compose -f tools/local-sip-server/compose.yml up -d --build
docker-compose -f tools/local-sip-server/compose.yml ps
```

## Stop

```bash
docker compose -f tools/local-sip-server/compose.yml down -v
```

```bash
docker-compose -f tools/local-sip-server/compose.yml down -v
```

## TeleFlow Settings

각 SIP Instance에 아래 값을 넣으면 됩니다.

| Field | Value |
|------|------|
| PBX Host | `127.0.0.1` |
| PBX Port | `5060` |
| Transport | `UDP` |
| Register | `On` |
| Register Auth | `Off` |

테스트 계정은 `1000`-`1999` 범위로 생성되어 있으며 전체 목록은 `sip-pool-accounts.csv`에 있습니다. Docker image build 시 이 CSV를 읽어 `/etc/asterisk/pjsip-pool.conf`를 생성합니다. 현재 CSV는 DN 목록만 관리하며 인증 계정은 생성하지 않습니다.

샘플:

| DN |
|----|
| `1000` |
| `1001` |
| `1002` |

계정 config를 다시 생성해야 하면 아래 명령을 사용하세요. 기본값은 `1000`부터 1000개이며, `SIP_POOL_START`, `SIP_POOL_COUNT`, `SIP_POOL_MAX_CONTACTS` 환경변수로 조정할 수 있습니다.

```bash
tools/local-sip-server/scripts/generate-pool-config.sh
```

CSV를 직접 수정한 뒤 로컬 파일에 반영하려면 아래 명령을 사용하세요. Docker build는 이 동작을 자동으로 수행합니다.

```bash
tools/local-sip-server/scripts/generate-pool-config.sh --from-csv
```

## Recommended Manual Checks

### 1. Registration only

- TeleFlow에서 `1000`, `1001` 두 SIP Instance를 만든다.
- 둘 다 위 표의 PBX 정보를 채운다.
- 실행 후 Asterisk CLI 또는 `docker compose ... logs` / `docker-compose ... logs`에서 REGISTER가 보이는지 확인한다.

### 2. PBX-routed incoming test

- Caller instance: `DN 1000`
- Callee instance: `DN 1001`
- Caller 체인에서 `MakeCall(number=700)`을 사용한다.
- Callee 체인에서 `INCOMING(number=1001)` 뒤 `Answer`를 연결한다.

이 흐름은 Asterisk가 `700 -> 1001`로 재발신하므로, TeleFlow의 registration + incoming path를 같이 검증할 수 있습니다.

### 3. Media echo test

- `1000` 또는 `1001`에서 `MakeCall(number=600)`을 실행한다.
- 연결 후 `Echo()` extension으로 RTP 왕복과 codec 협상을 확인한다.
- SIPFLOW가 RTP를 송신하는지 확인하려면 연결 뒤 `PlayAudio(filePath=<8kHz mono WAV>)`를 실행하고, Asterisk echo 또는 RTP capture에서 packet이 들어오는지 확인한다.
- inbound early media 송신은 callee 체인에서 `INCOMING(number=1001)` 뒤 `Ringing(filePath=<8kHz mono WAV>)`를 연결해 `183 Session Progress + SDP` 이후 RTP가 나가는지 확인한다.

## Important Behavior Note

TeleFlow는 번호 기반 `MakeCall`을 source SIP Instance의 PBX 설정으로 해석합니다.  
대상 번호가 다른 local SIP Instance DN과 일치해도 앱 내부 loopback URI로 PBX를 우회하지 않습니다.

`600`, `700`, `701`, `702` 같은 helper extension은 PBX가 제공하는 echo/forward 시나리오를 검증할 때 사용하세요.
