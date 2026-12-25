package scenario

import (
	"context"
	"errors"

	"teleflow/internal/core/scenario/domain"
	"teleflow/internal/core/scenario/ports"
)

const DefaultProjectID = "default"

type Service struct {
	repo      ports.Repository
	projectID string
}

func NewService(repo ports.Repository, projectID string) *Service {
	if projectID == "" {
		projectID = DefaultProjectID
	}
	return &Service{
		repo:      repo,
		projectID: projectID,
	}
}

func (s *Service) CreateScenario(ctx context.Context, name string) (*domain.Scenario, error) {
	return s.repo.CreateScenario(ctx, s.projectID, name)
}

func (s *Service) SaveScenario(ctx context.Context, id, flowData string) error {
	clean, _, err := domain.SplitRegisterAuth(flowData)
	if err != nil {
		return err
	}
	if clean != flowData {
		return errors.New("inline_register_auth_not_allowed")
	}
	flow, err := domain.NewFlowDefinition(flowData)
	if err != nil {
		return err
	}
	return s.repo.SaveScenario(ctx, id, flow.String())
}

func (s *Service) LoadScenario(ctx context.Context, id string) (*domain.Scenario, error) {
	return s.repo.LoadScenario(ctx, id)
}

func (s *Service) ListScenarios(ctx context.Context) ([]domain.ScenarioListItem, error) {
	return s.repo.ListScenarios(ctx, s.projectID)
}

func (s *Service) DeleteScenario(ctx context.Context, id string) error {
	return s.repo.DeleteScenario(ctx, id)
}

func (s *Service) RenameScenario(ctx context.Context, id, newName string) error {
	return s.repo.RenameScenario(ctx, id, newName)
}
