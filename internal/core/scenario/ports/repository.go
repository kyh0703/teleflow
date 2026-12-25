package ports

import (
	"context"

	"teleflow/internal/core/scenario/domain"
)

// Repository is the scenario persistence port required by application adapters.
type Repository interface {
	CreateScenario(ctx context.Context, projectID, name string) (*domain.Scenario, error)
	SaveScenario(ctx context.Context, id, flowData string) error
	LoadScenario(ctx context.Context, id string) (*domain.Scenario, error)
	ListScenarios(ctx context.Context, projectID string) ([]domain.ScenarioListItem, error)
	DeleteScenario(ctx context.Context, id string) error
	RenameScenario(ctx context.Context, id, newName string) error
	Close() error
}
type MigratableRepository interface {
	Repository
	ReplaceRegisterFlow(ctx context.Context, id, previous, clean string) error
}

// Loader is the scenario read port required by execution.
type Loader interface {
	LoadScenario(ctx context.Context, id string) (*domain.Scenario, error)
}
