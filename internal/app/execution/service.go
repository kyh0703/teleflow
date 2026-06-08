package execution

import (
	"context"
	"log/slog"

	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

type EventEmitter = ports.EventEmitter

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
	DescribeScenarioLabel(scenarioID string) string
	StartScenario(scenarioID string) error
	StopScenario() error
	IsRunning() bool
}

type Service struct {
	runner Runner
}

func NewService(runner Runner) *Service {
	return &Service{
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
	s.runner.SetContext(ctx)
}

func (s *Service) SetEventEmitter(emitter EventEmitter) {
	s.runner.SetEventEmitter(emitter)
}

func (s *Service) SetLoggerFactory(fn func(context.Context, string) *slog.Logger) {
	s.runner.SetLoggerFactory(fn)
}

func (s *Service) DescribeScenarioLabel(scenarioID string) string {
	return s.runner.DescribeScenarioLabel(scenarioID)
}

func (s *Service) StartScenario(scenarioID string) error {
	return s.runner.StartScenario(scenarioID)
}

func (s *Service) StopScenario() error {
	return s.runner.StopScenario()
}

func (s *Service) IsRunning() bool {
	return s.runner.IsRunning()
}
