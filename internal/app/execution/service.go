package execution

import (
	"context"
	"fmt"
	"log/slog"
	"strings"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

type EventEmitter = ports.EventEmitter
type CompiledScenario = ports.CompiledScenario

const (
	EventNodeState     = "scenario:node-state"
	EventInstanceState = "scenario:instance-state"
	EventActionLog     = "scenario:action-log"
	EventStarted       = "scenario:started"
	EventCompleted     = "scenario:completed"
	EventFailed        = "scenario:failed"
	EventStopped       = "scenario:stopped"
)

type Runner interface {
	SetContext(ctx context.Context)
	SetEventEmitter(EventEmitter)
	SetLoggerFactory(fn func(context.Context, string) *slog.Logger)
	StartCompiledScenario(ctx context.Context, scenario CompiledScenario) error
	StopScenario() error
	IsRunning() bool
}

type Service struct {
	ctx    context.Context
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

func (s *Service) SetContext(ctx context.Context) {
	s.ctx = ctx
	s.runner.SetContext(ctx)
}

func (s *Service) SetEventEmitter(emitter EventEmitter) {
	s.runner.SetEventEmitter(emitter)
}

func (s *Service) SetLoggerFactory(fn func(context.Context, string) *slog.Logger) {
	s.runner.SetLoggerFactory(fn)
}

func (s *Service) DescribeScenarioLabel(scenarioID string) string {
	fallback := strings.TrimSpace(scenarioID)
	if fallback == "" || s.repo == nil {
		return fallback
	}

	scn, err := s.repo.LoadScenario(s.requestContext(), scenarioID)
	if err != nil {
		return fallback
	}

	name := strings.TrimSpace(scn.Name)
	if name == "" {
		return fallback
	}
	return name
}

func (s *Service) StartScenario(scenarioID string) error {
	if s.repo == nil {
		return fmt.Errorf("scenario repository is required")
	}

	scn, err := s.repo.LoadScenario(s.requestContext(), scenarioID)
	if err != nil {
		return err
	}

	flowData, err := compiler.FilterRunnableFlowData(scn.FlowData)
	if err != nil {
		return err
	}

	graph, err := compiler.ParseScenario(flowData)
	if err != nil {
		return err
	}

	return s.runner.StartCompiledScenario(s.requestContext(), CompiledScenario{
		ID:    scn.ID,
		Name:  scn.Name,
		Graph: graph,
	})
}

func (s *Service) StopScenario() error {
	return s.runner.StopScenario()
}

func (s *Service) IsRunning() bool {
	return s.runner.IsRunning()
}

func (s *Service) requestContext() context.Context {
	if s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}
