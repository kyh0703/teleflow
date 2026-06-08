package ports

import "teleflow/internal/core/scenario/domain"

// Repository is the scenario persistence port required by application adapters.
type Repository interface {
	CreateScenario(projectID, name string) (*domain.Scenario, error)
	SaveScenario(id, flowData string) error
	LoadScenario(id string) (*domain.Scenario, error)
	ListScenarios(projectID string) ([]domain.ScenarioListItem, error)
	DeleteScenario(id string) error
	RenameScenario(id, newName string) error
	Close() error
}

// Loader is the scenario read port required by execution.
type Loader interface {
	LoadScenario(id string) (*domain.Scenario, error)
}
