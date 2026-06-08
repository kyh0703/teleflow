package ports

import "teleflow/internal/core/scenario/domain"

// ScenarioRepository is the scenario persistence port required by execution.
type ScenarioRepository interface {
	LoadScenario(id string) (*domain.Scenario, error)
}
