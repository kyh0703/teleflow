package binding

import (
	"teleflow/internal/adapters/sip/diago"
	"teleflow/internal/app/entitlement"
	"teleflow/internal/config"
)

type DeskResources struct {
	Access      string  `json:"access"`
	LimitFD     uint64  `json:"limitFD"`
	AvailableFD *uint64 `json:"availableFD"`
}

func (e *EngineBinding) PreflightDesk() DeskResources {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if config.ProductionWorkspace() {
		return DeskResources{Access: "production"}
	}
	limit, available := diago.DescriptorHeadroom()
	return DeskResources{Access: entitlement.PreflightRun(), LimitFD: limit, AvailableFD: available}
}
