package binding

import (
	"teleflow/internal/adapters/sip/diago"
	"teleflow/internal/app/entitlement"
)

func (e *EngineBinding) StartDeviceRegistration(id string, request diago.DeviceRequest) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := entitlement.CheckRun(e.ctx); err != nil {
		return err
	}
	return e.devices.Start(e.ctx, id, request)
}

func (e *EngineBinding) StopDeviceRegistration(id string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.devices.Stop(id)
}

func (e *EngineBinding) DeviceRegistrations() map[string]diago.DeviceStatus {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.devices.Snapshot()
}

func CloseDeviceRegistrations(e *EngineBinding) {
	e.devices.Close()
}
