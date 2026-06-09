# State

current_version: v4

## Current Version
- active version은 `v4`다.
- 현재 작업은 execution timeline이 trunk -> extension 통화의 call SIP 흐름을 register-only처럼 표시하는 문제를 추적한다.

## Completed Versions
- v1
- v2 (`docs/v2/completed/`)
- v3 (`docs/v3/completed/`): 2026-05-20에 close 처리됐다.
  - Wails3 release readiness, manifest, runtime binding, release naming/window title 정리를 완료했다.
  - SIP start/register/outbound/inbound 실행 흐름, PBX routing, ACK/Answer/Respond/Ringing/Release, RTP capability 관련 동작을 정리했다.
  - execution timeline/log/footer에서 register/call stream, raw SIP detail, failure reason, current scenario run, readable labels를 개선했다.
  - builder/start node/settings/notices/sidebar/global status UI와 TeleFlow copy/branding/i18n 정리를 완료했다.
  - SQLite/WAL, Bun SQLite repository/save behavior, scenario persistence/load diagnostics, cleanup/unregister stability를 보강했다.

## Notes
- `v2`에서 merge된 verified plan들은 모두 `docs/v2/completed/`로 이동했다.
- `v2`는 docs closeout까지 마무리되어 닫혔다.
- 2026-03-27에 `v1` active plan을 강제 완료 처리하고 version을 닫았다.
- `v3`에서 반영된 plan들은 모두 `docs/v3/completed/`로 이동했고, `docs/v3/plans/`는 비웠다.
- 2026-06-09에 bug fix 작업을 위해 `v4`를 열었다.
