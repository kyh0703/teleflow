package main

import (
	"time"

	"teleflow/internal/adapters/wails/binding"
	"teleflow/internal/app/execution/testhistory"
)

func (a *App) GetTestDashboard(hours int) (testhistory.Dashboard, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return a.scenarioRepo.GetTestDashboard(a.ctx, "default", hours, time.Now().UnixMilli())
}
