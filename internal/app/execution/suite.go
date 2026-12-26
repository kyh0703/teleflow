package execution

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/google/uuid"

	"teleflow/internal/app/execution/testsuite"
	"teleflow/internal/core/execution/ports"
)

var errSuiteStopped = errors.New("suite stopped")

type activeSuite struct {
	id      string
	ctx     context.Context
	cancel  context.CancelFunc
	done    chan struct{}
	stopped bool
	stop    *runnerStop
}

func (s *Service) RunMonitoredSuite(suiteID string, items []testsuite.Item) (testsuite.Summary, error) {
	if strings.TrimSpace(suiteID) == "" {
		return testsuite.Summary{}, errors.New("suite ID is required")
	}
	if len(items) < 1 || len(items) > testsuite.MaxItems {
		return testsuite.Summary{}, fmt.Errorf("a suite must contain 1 to %d scenarios", testsuite.MaxItems)
	}
	suite, err := s.reserveSuite(suiteID)
	if err != nil {
		return testsuite.Summary{}, err
	}
	summary, err := s.runSuite(suite, items)
	summary.Stopped = s.finishSuite(suite)
	return summary, err
}

func (s *Service) reserveSuite(suiteID string) (*activeSuite, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing {
		return nil, errors.New("execution service is shutting down")
	}
	if s.suite != nil || s.starting != nil || s.drained != nil || s.stopping != nil {
		return nil, errors.New("scenario already running")
	}
	ctx, cancel := context.WithCancel(s.ctx)
	s.suite = &activeSuite{id: suiteID, ctx: ctx, cancel: cancel, done: make(chan struct{})}
	return s.suite, nil
}

func (s *Service) runSuite(suite *activeSuite, items []testsuite.Item) (testsuite.Summary, error) {
	results := make([]testsuite.Step, len(items))
	checks := make([]testChecks, len(items))
	seen := make(map[string]struct{}, len(items))
	for i, item := range items {
		id := strings.TrimSpace(item.ScenarioID)
		if id == "" {
			return testsuite.Summary{}, fmt.Errorf("suite item %d: scenario ID is required", i+1)
		}
		if _, duplicate := seen[id]; duplicate {
			return testsuite.Summary{}, fmt.Errorf("suite item %d: duplicate scenario ID %q", i+1, id)
		}
		seen[id] = struct{}{}
		parsed, err := parseChecks(item.Expectations, item.Gate)
		if err != nil {
			return testsuite.Summary{}, fmt.Errorf("suite item %d (%s): %w", i+1, id, err)
		}
		checks[i] = parsed
		results[i] = testsuite.Step{ScenarioID: id, State: "not-run"}
	}

	runPrefix := uuid.NewString() + ":"
	stopped := false
	for i := range results {
		step := &results[i]
		if !stopped {
			stopped = s.runSuiteStep(suite, i, step, checks[i], runPrefix+strconv.Itoa(i), items[i].LocalOnly, items[i].RegisterApproval)
		}
		s.emitSuiteStep(suite.id, i, *step)
	}
	return testsuite.Summary{SuiteID: suite.id, Results: results}, nil
}

func (s *Service) runSuiteStep(suite *activeSuite, index int, step *testsuite.Step, checks testChecks, runID string, localOnly bool, approval *ports.RegisterApproval) bool {
	test := checks.newTest(step.ScenarioID, runID)
	test.localOnly = localOnly
	err := s.start(step.ScenarioID, test, suite, func() {
		step.State = "running"
		s.emitSuiteStep(suite.id, index, *step)
	}, nil, approval)
	if errors.Is(err, errSuiteStopped) {
		if step.State == "running" {
			step.State = "stopped"
		}
		return true
	}
	if err != nil {
		step.State, step.Error = "error", err.Error()
		return false
	}
	outcome := <-test.done
	step.Outcome = &outcome
	switch {
	case outcome.Result.Execution == "stopped":
		step.State = "stopped"
	case outcome.Result.Passed:
		step.State = "passed"
	default:
		step.State = "failed"
	}
	return false
}

func (s *Service) emitSuiteStep(suiteID string, index int, step testsuite.Step) {
	s.emit(EventSuiteStep, map[string]any{"suiteId": suiteID, "index": index, "step": step})
}

func (s *Service) StopSuite(suiteID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.suite == nil || s.suite.id != suiteID {
		return errors.New("suite ID does not match the active suite")
	}
	s.stopSuiteLocked(s.suite)
	return nil
}

func (s *Service) stopSuiteLocked(suite *activeSuite) {
	if suite.stopped {
		return
	}
	suite.stopped = true
	if s.test != nil {
		s.test.stopped = true
		suite.stop = s.stopRunnerLocked()
	}
	if s.starting != nil {
		suite.cancel()
	}
}

func (s *Service) finishSuite(suite *activeSuite) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if suite.stop != nil {
		s.mu.Unlock()
		<-suite.stop.done
		s.mu.Lock()
	}
	suite.cancel()
	s.suite = nil
	close(suite.done)
	return suite.stopped
}
