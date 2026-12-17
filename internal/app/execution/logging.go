package execution

import (
	"context"
	"encoding/json"
	"fmt"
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
func (s *Service) saveRTPDiagnostics(data, media map[string]any) {
	id, _ := data["sipCallId"].(string)
	instance, _ := data["instanceId"].(string)
	label, _ := data["instanceLabel"].(string)
	at, _ := data["timestamp"].(int64)
	sent, _ := data["sent"].(uint64)
	received, _ := data["received"].(uint64)
	summary := runlog.RTPDiagnostics{SIPCallID: id, Sent: sent, Received: received, Media: media}
	s.logSink.Append(runlog.Entry{RunID: s.logRun.ID, SIPCallID: id,
		Event: runlog.Event{Kind: "rtp-diagnostics", Sequence: s.logSequence.Add(1), Timestamp: at, InstanceID: instance, InstanceLabel: label,
			Level: "info", Source: "engine", Message: fmt.Sprintf("RTP · TX %d · RX %d", sent, received)},
		Data: map[string]any{"rtpDiagnostics": summary},
	})
	s.logRun.EventCount++
}

func (s *Service) saveRecording(data map[string]any) {
	path, _ := data["recordingPath"].(string)
	started, _ := data["recordingStartedAt"].(int64)
	callID, _ := data["sipCallId"].(string)
	instanceID, _ := data["instanceId"].(string)
	label, _ := data["instanceLabel"].(string)
	s.logSink.Append(runlog.Entry{RunID: s.logRun.ID, Recording: &runlog.Recording{
		ID: uuid.NewString(), Path: path, StartedAt: started, SIPCallID: callID,
		InstanceID: instanceID, InstanceLabel: label,
	}})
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
