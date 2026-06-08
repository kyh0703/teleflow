package ports

import (
	"context"

	"teleflow/internal/core/scenario/domain"
)

// ScenarioRepository is the scenario persistence port required by execution.
type ScenarioRepository interface {
	LoadScenario(ctx context.Context, id string) (*domain.Scenario, error)
}
