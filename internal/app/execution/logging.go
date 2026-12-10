package execution

import (
	"context"
	"encoding/json"
	"github.com/google/uuid"
	"teleflow/internal/app/runlog"
	"teleflow/internal/core/execution/ports"
	"time"
)

func (s *Service) Emit(name string, data map[string]any) { s.emit(name, data) }
func (s *Service) SetLogSink(sink runlog.Sink) {
	s.mu.Lock()
	s.logSink = sink
	s.mu.Unlock()
	if observed, ok := sink.(interface{ SetObserver(func(runlog.Run)) }); ok {
		observed.SetObserver(s.notifyLogRun)
	}
}
func (s *Service) loggingContext(ctx context.Context) context.Context {
	return ports.WithLogEmitter(ports.WithLogSequencer(ctx, func() int64 { return s.logSequence.Add(1) }), emitFunc(s.emit))
}
func (s *Service) notifyLogRun(run runlog.Run) {
	data, err := json.Marshal(run)
	if err != nil {
		return
	}
	var payload map[string]any
	if json.Unmarshal(data, &payload) != nil {
		return
	}
	s.mu.Lock()
	emitter := s.emitter
	s.mu.Unlock()
	if emitter != nil {
		emitter.Emit("log:run-updated", payload)
	}
}
func (s *Service) newLogRun(scenarioID, label string, test *activeTest, suite *activeSuite) {
	if s.logSink == nil {
		return
	}
	kind := "run"
	suiteID := ""
	if test != nil {
		kind = "test"
	}
	if suite != nil {
		kind = "suite"
		suiteID = suite.id
	}
	run := runlog.Run{ID: uuid.NewString(), Kind: kind, ScenarioID: scenarioID, ScenarioName: label, SuiteID: suiteID, StartedAt: time.Now().UnixMilli(), Outcome: "running"}
	s.logRun = &run
	s.logSink.Start(run)
}
func (s *Service) finishLogRun(run *runlog.Run, sink runlog.Sink, state, reason string, testRunID int64, verdict any) {
	if run == nil || sink == nil {
		return
	}
	run.Outcome = state
	run.Error = reason
	run.TestRunID = testRunID
	run.FinishedAt = time.Now().UnixMilli()
	sink.Finish(*run, verdict)
}
