package binding

import (
	"context"
	"fmt"

	_ "github.com/emiago/diago" // SIP engine library - imported for dependency tracking
	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/adapters/wails/logbridge"
	"teleflow/internal/engine"
	"teleflow/internal/version"
)

// EngineBinding provides frontend bindings for SIP engine operations
type EngineBinding struct {
	ctx    context.Context
	engine *engine.Engine
}

// NewEngineBinding creates a new EngineBinding instance
func NewEngineBinding(eng *engine.Engine) *EngineBinding {
	return &EngineBinding{
		engine: eng,
	}
}

func (e *EngineBinding) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	e.ctx = ctx
	return nil
}

// Ping returns "pong" for connectivity testing
func (e *EngineBinding) Ping() string {
	logbridge.RuntimeInfo(e.ctx, "Ping called")
	return "pong"
}

// GetVersion returns the current version
func (e *EngineBinding) GetVersion() string {
	return version.Version
}

// GetSupportedCommands returns backend-supported command names.
func (e *EngineBinding) GetSupportedCommands() []string {
	return engine.SupportedCommands()
}

// GetSupportedEvents returns backend-supported event names.
func (e *EngineBinding) GetSupportedEvents() []string {
	return engine.SupportedEvents()
}

// StartScenario starts a scenario execution
func (e *EngineBinding) StartScenario(scenarioID string) error {
	message := fmt.Sprintf("Starting scenario: %s", e.engine.DescribeScenarioLabel(scenarioID))
	logbridge.RuntimeInfo(e.ctx, message)
	if err := e.engine.StartScenario(scenarioID); err != nil {
		logbridge.RuntimeError(e.ctx, "Failed to start scenario", err)
		return err
	}
	return nil
}

// StopScenario stops the running scenario
func (e *EngineBinding) StopScenario() error {
	logbridge.RuntimeInfo(e.ctx, "Stopping scenario")
	if err := e.engine.StopScenario(); err != nil {
		logbridge.RuntimeError(e.ctx, "Failed to stop scenario", err)
		return err
	}
	return nil
}

// IsRunning returns whether a scenario is currently running
func (e *EngineBinding) IsRunning() bool {
	return e.engine.IsRunning()
}
