package binding

import (
	"context"
	"errors"
	"testing"

	appscenario "teleflow/internal/app/scenario"
	"teleflow/internal/core/scenario/domain"
	"teleflow/internal/core/scenario/ports"
)

func TestMonitorAlertsResolveWorkspaceOnFirstUse(t *testing.T) {
	useHome := func(home string) {
		t.Setenv("HOME", home)
		t.Setenv("XDG_CONFIG_HOME", home)
		t.Setenv("AppData", home)
	}
	useHome(t.TempDir())
	engine := NewEngineBinding(nil)
	if _, err := engine.SaveMonitorAlertSettings(true, "generic", "https://example.com/customer"); err != nil {
		t.Fatal(err)
	}
	next := NewEngineBinding(nil)
	useHome(t.TempDir())
	*engine = *next
	settings, err := engine.GetMonitorAlertSettings()
	if err != nil || settings.Enabled {
		t.Fatalf("inherited a different workspace's alerts: %+v, %v", settings, err)
	}
	if _, err := engine.SaveMonitorAlertSettings(true, "generic", "https://example.com/next"); err != nil {
		t.Fatal(err)
	}
	var standalone EngineBinding
	settings, err = standalone.GetMonitorAlertSettings()
	if err != nil || !settings.Enabled || settings.Provider != "generic" {
		t.Fatalf("missing current workspace alerts: %+v, %v", settings, err)
	}
}

type interruptedScenarioRepo struct {
	ports.Repository
}

func (interruptedScenarioRepo) ListScenarios(context.Context, string) ([]domain.ScenarioListItem, error) {
	if WorkspaceGate.TryLock() {
		WorkspaceGate.Unlock()
		return nil, errors.New("workspace switch allowed during repository read")
	}
	return nil, context.Canceled
}

func TestWorkspaceSwitchAfterInterruptedScenarioRead(t *testing.T) {
	binding := NewScenarioBinding(appscenario.NewService(interruptedScenarioRepo{}, appscenario.DefaultProjectID))
	if _, err := binding.ListScenarios(); !errors.Is(err, context.Canceled) {
		t.Fatalf("scenario read: %v", err)
	}
	if !WorkspaceGate.TryLock() {
		t.Fatal("workspace switch blocked after interrupted read")
	}
	WorkspaceGate.Unlock()
}
