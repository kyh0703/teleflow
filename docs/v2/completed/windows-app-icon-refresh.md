# Windows App Icon Refresh

## Goal
- `build/appicon.png` 변경이 Windows 앱 아이콘에도 반영되도록 `build/windows/icon.ico` 재생성 경로를 확인하고 빌드 증거를 남긴다.

## Workspace
- Branch: feat/v2-windows-app-icon-refresh
- Base: main
- Isolation: required

## Task Graph
### Task T1
- Goal: worktree에서 기존 `build/windows/icon.ico`를 제거해 Wails가 새 아이콘을 생성할 수 있는 상태로 만든다.
- Depends on:
  - none
- Write Scope:
  - `build/windows/icon.ico`
- Read Context:
  - `build/README.md`
  - `build/appicon.png`
- Checks:
  - `Test-Path build\\windows\\icon.ico`
- Parallel-safe: no

### Task T2
- Goal: `wails build -clean`으로 Windows 아이콘과 빌드 산출물을 재생성하고 결과를 확인한다.
- Depends on:
  - T1
- Write Scope:
  - `build/windows/icon.ico`
  - `build/bin/**`
- Read Context:
  - `wails.json`
  - `build/appicon.png`
  - `build/windows/installer/project.nsi`
- Checks:
  - `wails build -clean`
  - `Get-Item build\\windows\\icon.ico | Select-Object Length, LastWriteTime`
- Parallel-safe: no
