package binding

import (
	"context"
	"fmt"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/adapters/wails/logbridge"
	appscenario "teleflow/internal/app/scenario"
)

// ScenarioBinding provides frontend bindings for scenario persistence operations
type ScenarioBinding struct {
	ctx      context.Context
	scenario *appscenario.Service
}

func scenarioLogLabel(name, fallback string) string {
	if name != "" {
		return name
	}

	return fallback
}

func (s *ScenarioBinding) requestContext() context.Context {
	if s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}

func (s *ScenarioBinding) describeScenario(id string) string {
	scn, err := s.scenario.LoadScenario(s.requestContext(), id)
	if err != nil {
		return id
	}

	return scenarioLogLabel(scn.Name, id)
}

// NewScenarioBinding creates a new ScenarioBinding instance
func NewScenarioBinding(service *appscenario.Service) *ScenarioBinding {
	return &ScenarioBinding{
		scenario: service,
	}
}

func (s *ScenarioBinding) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	s.ctx = ctx
	return nil
}

// CreateScenario creates a new scenario with the given name
func (s *ScenarioBinding) CreateScenario(name string) (*ScenarioDTO, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	message := fmt.Sprintf("Creating scenario: %s", name)
	logbridge.RuntimeInfo(s.ctx, message)

	sc, err := s.scenario.CreateScenario(s.requestContext(), name)
	if err != nil {
		logbridge.RuntimeError(s.ctx, "Failed to create scenario", err)
		return nil, err
	}

	successMessage := fmt.Sprintf("Scenario created: %s", scenarioLogLabel(sc.Name, name))
	logbridge.RuntimeInfo(s.ctx, successMessage)
	return newScenarioDTO(sc), nil
}

// SaveScenario saves the flow data for an existing scenario
func (s *ScenarioBinding) SaveScenario(id, flowData string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	scenarioLabel := s.describeScenario(id)
	message := fmt.Sprintf("Saving scenario: %s", scenarioLabel)
	logbridge.RuntimeInfo(s.ctx, message)

	err := s.scenario.SaveScenario(s.requestContext(), id, flowData)
	if err != nil {
		logbridge.RuntimeError(s.ctx, "Failed to save scenario", err)
		return err
	}

	successMessage := fmt.Sprintf("Scenario saved: %s", scenarioLabel)
	logbridge.RuntimeInfo(s.ctx, successMessage)
	return nil
}

// LoadScenario loads a scenario by ID
func (s *ScenarioBinding) LoadScenario(id string) (*ScenarioDTO, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	scenarioLabel := s.describeScenario(id)
	message := fmt.Sprintf("Loading scenario: %s", scenarioLabel)
	logbridge.RuntimeInfo(s.ctx, message)

	sc, err := s.scenario.LoadScenario(s.requestContext(), id)
	if err != nil {
		logbridge.RuntimeError(s.ctx, "Failed to load scenario", err)
		return nil, err
	}

	successMessage := fmt.Sprintf("Scenario loaded: %s", scenarioLogLabel(sc.Name, scenarioLabel))
	logbridge.RuntimeInfo(s.ctx, successMessage)
	return newScenarioDTO(sc), nil
}

// ListScenarios lists all scenarios in the default project
func (s *ScenarioBinding) ListScenarios() ([]ScenarioListItemDTO, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	logbridge.RuntimeInfo(s.ctx, "Listing scenarios")

	scenarios, err := s.scenario.ListScenarios(s.requestContext())
	if err != nil {
		logbridge.RuntimeError(s.ctx, "Failed to list scenarios", err)
		return nil, err
	}

	successMessage := fmt.Sprintf("Found %d scenarios", len(scenarios))
	logbridge.RuntimeInfo(s.ctx, successMessage)
	items := make([]ScenarioListItemDTO, 0, len(scenarios))
	for _, scenarioItem := range scenarios {
		items = append(items, newScenarioListItemDTO(scenarioItem))
	}

	return items, nil
}

// DeleteScenario deletes a scenario by ID
func (s *ScenarioBinding) DeleteScenario(id string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	scenarioLabel := s.describeScenario(id)
	message := fmt.Sprintf("Deleting scenario: %s", scenarioLabel)
	logbridge.RuntimeInfo(s.ctx, message)

	err := s.scenario.DeleteScenario(s.requestContext(), id)
	if err != nil {
		logbridge.RuntimeError(s.ctx, "Failed to delete scenario", err)
		return err
	}

	successMessage := fmt.Sprintf("Scenario deleted: %s", scenarioLabel)
	logbridge.RuntimeInfo(s.ctx, successMessage)
	return nil
}

// RenameScenario renames a scenario
func (s *ScenarioBinding) RenameScenario(id, newName string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	previousLabel := s.describeScenario(id)
	message := fmt.Sprintf("Renaming scenario %s -> %s", previousLabel, newName)
	logbridge.RuntimeInfo(s.ctx, message)

	err := s.scenario.RenameScenario(s.requestContext(), id, newName)
	if err != nil {
		logbridge.RuntimeError(s.ctx, "Failed to rename scenario", err)
		return err
	}

	successMessage := fmt.Sprintf("Scenario renamed: %s -> %s", previousLabel, newName)
	logbridge.RuntimeInfo(s.ctx, successMessage)
	return nil
}
