package execution

import (
	"encoding/json"
	"errors"
	"strings"

	"github.com/google/uuid"

	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/config"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/scenario/domain"
)

func (s *Service) RunDeskTest(name, flow string, expectations []string, runID string, approval *ports.RegisterApproval) (testhistory.Outcome, error) {
	if config.ProductionWorkspace() {
		return testhistory.Outcome{}, errors.New("test desk is disabled in production workspaces")
	}
	if err := uuid.Validate(runID); err != nil || strings.TrimSpace(name) == "" || !json.Valid([]byte(flow)) {
		return testhistory.Outcome{}, errors.New("invalid test desk request")
	}
	checks, err := parseChecks(expectations, "")
	if err != nil {
		return testhistory.Outcome{}, err
	}
	id := "desk-" + runID
	test := checks.newTest(id, runID)
	test.draft = &domain.Scenario{ID: id, Name: name, FlowData: flow}
	err = s.start(id, test, nil, nil, nil, approval)
	test.draft.FlowData = ""
	if test.cancel != nil {
		defer test.cancel()
	}
	if err != nil {
		return testhistory.Outcome{}, err
	}
	return <-test.done, nil
}

func (s *Service) StopMonitoredTest(runID string) error {
	s.mu.Lock()
	if s.test == nil || s.test.draft == nil || s.test.runID != runID || runID == "" {
		s.mu.Unlock()
		return errors.New("test desk run is no longer active")
	}
	if s.starting != nil {
		s.test.stopped = true
		s.test.cancel()
	}
	stop := s.stopRunnerLocked()
	s.mu.Unlock()
	<-stop.done
	if errors.Is(stop.err, errNoRunningScenario) {
		return nil
	}
	return stop.err
}
