package ports

import "teleflow/internal/scenario"

// ScenarioRepository is the scenario persistence port required by execution.
type ScenarioRepository interface {
	LoadScenario(id string) (*scenario.Scenario, error)
}
