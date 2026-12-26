package execution

import (
	"context"
	"log/slog"
	"testing"
)

type testRunner struct {
	emitter EventEmitter
	start   func(string) error
}

func (*testRunner) SetContext(context.Context)                                  {}
func (r *testRunner) SetEventEmitter(e EventEmitter)                            { r.emitter = e }
func (*testRunner) SetLoggerFactory(func(context.Context, string) *slog.Logger) {}
func (*testRunner) DescribeScenarioLabel(_ context.Context, id string) string   { return id }
func (r *testRunner) StartScenario(id string) error                             { return r.start(id) }
func (*testRunner) StopScenario() error                                         { return nil }
func (*testRunner) IsRunning() bool                                             { return false }

func TestScenarioTestUsesWireEvidenceDuringStartup(t *testing.T) {
	runner := &testRunner{}
	service := NewService(runner)
	runner.start = func(id string) error {
		runner.emitter.Emit(EventActionLog, map[string]any{"source": "sip", "sipMessage": map[string]any{
			"direction": "received", "messageType": "response", "method": "REGISTER", "responseCode": 200, "callId": "reg-1",
		}})
		runner.emitter.Emit(EventActionLog, map[string]any{"source": "action", "sipMessage": map[string]any{
			"direction": "received", "messageType": "response", "method": "INVITE", "responseCode": 200,
		}})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	got, err := service.RunTest("regression", []string{"REGISTER=200", "INVITE=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if got.Passed || got.Execution != "completed" || len(got.Checks) != 2 || !got.Checks[0].Passed || got.Checks[1].Passed {
		t.Fatalf("unexpected verdict: %+v", got)
	}
	if msgs := got.Evidence["REGISTER"]; len(msgs) != 1 || msgs[0].CallID != "reg-1" || msgs[0].Code != 200 {
		t.Fatalf("missing registration evidence: %+v", msgs)
	}
}

func TestScenarioTestCannotCaptureAnotherRun(t *testing.T) {
	runner := &testRunner{}
	service := NewService(runner)
	started := make(chan struct{})
	runner.start = func(id string) error {
		if id != "regular" {
			t.Errorf("unexpected scenario started: %s", id)
		}
		close(started)
		return nil
	}
	if err := service.StartScenario("regular", nil); err != nil {
		t.Fatal(err)
	}
	<-started
	if _, err := service.RunTest("checks", []string{"INVITE=200"}, ""); err == nil {
		t.Fatal("started a test while a normal scenario awaited completion")
	}
	runner.emitter.Emit(EventCompleted, nil)
	runner.start = func(string) error {
		runner.emitter.Emit(EventStopped, nil)
		return nil
	}
	got, err := service.RunTest("checks", []string{"INVITE=200"}, "")
	if err != nil || got.Passed || got.Execution != "stopped" {
		t.Fatalf("expected stopped verdict, got %+v (%v)", got, err)
	}
}
