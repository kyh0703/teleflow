package binding

import (
	"context"
	"sync"

	"teleflow/internal/app/monitoralerts"
)

var alertInitMu sync.Mutex

func (e *EngineBinding) alerts() *monitoralerts.Service {
	alertInitMu.Lock()
	if e.monitorAlerts == nil {
		e.monitorAlerts = sync.OnceValue(monitoralerts.New)
	}
	get := e.monitorAlerts
	alertInitMu.Unlock()
	return get()
}

func (e *EngineBinding) GetMonitorAlertSettings() (monitoralerts.Settings, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.alerts().Settings()
}

func (e *EngineBinding) SaveMonitorAlertSettings(enabled bool, provider, endpoint string) (monitoralerts.Settings, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.alerts().Save(enabled, provider, endpoint)
}

func (e *EngineBinding) TestMonitorAlert() error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.alerts().Test(e.alertContext())
}

func (e *EngineBinding) SendMonitorAlert(kind, runID string, at int64) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.alerts().Send(e.alertContext(), kind, runID, at)
}

func (e *EngineBinding) alertContext() context.Context {
	if e.ctx == nil {
		return context.Background()
	}
	return e.ctx
}
