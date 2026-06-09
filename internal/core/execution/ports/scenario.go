package ports

import (
	"context"

	executiondomain "teleflow/internal/core/execution/domain"
	"teleflow/internal/core/scenario/domain"
)

// ScenarioRepository is the scenario persistence port required by execution.
type ScenarioRepository interface {
	LoadScenario(ctx context.Context, id string) (*domain.Scenario, error)
}

// CompiledScenario is the executable scenario contract passed into a runtime adapter.
type CompiledScenario struct {
	ID    string
	Name  string
	Graph *executiondomain.ExecutionGraph
}
