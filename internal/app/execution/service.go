package execution

import (
	"context"
	"fmt"
	"strings"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

type CompiledScenario = ports.CompiledScenario

const (
	EventNodeState     = string(ports.EventNodeState)
	EventInstanceState = string(ports.EventInstanceState)
	EventActionLog     = string(ports.EventActionLog)
	EventStarted       = string(ports.EventStarted)
	EventCompleted     = string(ports.EventCompleted)
	EventFailed        = string(ports.EventFailed)
	EventStopped       = string(ports.EventStopped)
)

type Runner interface {
	StartCompiledScenario(ctx context.Context, scenario CompiledScenario) error
	StopScenario() error
	IsRunning() bool
}

type Service struct {
	repo   ports.ScenarioRepository
	runner Runner
}

func NewService(repo ports.ScenarioRepository, runner Runner) *Service {
	return &Service{
		repo:   repo,
		runner: runner,
	}
}

func SupportedCommands() []string {
	return domain.SupportedCommands()
}

func SupportedEvents() []string {
	return domain.SupportedEvents()
}

func (s *Service) DescribeScenarioLabel(ctx context.Context, scenarioID string) string {
	fallback := strings.TrimSpace(scenarioID)
	if fallback == "" || s.repo == nil {
		return fallback
	}

	scn, err := s.repo.LoadScenario(requestContext(ctx), scenarioID)
	if err != nil {
		return fallback
	}

	name := strings.TrimSpace(scn.Name)
	if name == "" {
		return fallback
	}
	return name
}

func (s *Service) StartScenario(ctx context.Context, scenarioID string) error {
	if s.repo == nil {
		return fmt.Errorf("scenario repository is required")
	}

	reqCtx := requestContext(ctx)
	scn, err := s.repo.LoadScenario(reqCtx, scenarioID)
	if err != nil {
		return err
	}

	flow, err := scn.FlowDefinition()
	if err != nil {
		return err
	}

	runnableFlow, err := compiler.FilterRunnableFlowDefinition(flow)
	if err != nil {
		return err
	}

	graph, err := compiler.ParseFlowDefinition(runnableFlow)
	if err != nil {
		return err
	}

	return s.runner.StartCompiledScenario(reqCtx, CompiledScenario{
		ID:        scn.ID,
		ProjectID: scn.ProjectID,
		Name:      scn.Name,
		UpdatedAt: scn.UpdatedAt,
		Graph:     graph,
	})
}

func (s *Service) StopScenario() error {
	return s.runner.StopScenario()
}

func (s *Service) IsRunning() bool {
	return s.runner.IsRunning()
}

func requestContext(ctx context.Context) context.Context {
	if ctx != nil {
		return ctx
	}
	return context.Background()
}
