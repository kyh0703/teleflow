package binding

import (
	"teleflow/internal/app/execution"
	"teleflow/internal/app/scenario/templates"
)

func (e *EngineBinding) StartSoak(request templates.SoakRequest) (execution.SoakStatus, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.StartSoak(request)
}

func (e *EngineBinding) GetSoakStatus() execution.SoakStatus {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.GetSoakStatus()
}

func (e *EngineBinding) StopSoak(runID string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.StopSoak(runID)
}
