package execution

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"teleflow/internal/app/execution/testsuite"
	"teleflow/internal/core/execution/ports"
)

func suiteItem(id string) testsuite.Item {
	return testsuite.Item{ScenarioID: id, Expectations: []string{"INVITE=200"}}
}

func TestSuiteRunsInOrderAndContinuesAfterFailures(t *testing.T) {
	runner := &testRunner{}
	service := NewService(runner)
	var sequence, runIDs []string
	service.SetEventEmitter(emitFunc(func(name string, data map[string]any) {
		switch name {
		case "scenario:suite-step":
			if data["suiteId"] != "nightly" {
				t.Errorf("unexpected suite id: %v", data["suiteId"])
			}
			step := data["step"].(testsuite.Step)
			sequence = append(sequence, fmt.Sprintf("%d:%s:%s", data["index"], step.ScenarioID, step.State))
		case ports.EventPoolLoad:
			runIDs = append(runIDs, data["runId"].(string))
		}
	}))
	runner.start = func(id string) error {
		sequence = append(sequence, "start:"+id)
		if id == "missing" {
			return errors.New("not found")
		}
		runner.emitter.Emit(ports.EventPoolLoad, map[string]any{})
		if id == "match" {
			runner.emitter.Emit(EventActionLog, map[string]any{"source": "sip", "sipMessage": map[string]any{
				"direction": "received", "messageType": "response", "method": "INVITE", "responseCode": 200,
			}})
		}
		runner.emitter.Emit(EventCompleted, nil)
		return nil
	}
	got, err := service.RunMonitoredSuite("nightly", []testsuite.Item{suiteItem("mismatch"), suiteItem("missing"), suiteItem("match")})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"0:mismatch:running", "start:mismatch", "0:mismatch:failed",
		"1:missing:running", "start:missing", "1:missing:error",
		"2:match:running", "start:match", "2:match:passed",
	}
	if !slices.Equal(sequence, want) {
		t.Fatalf("execution and progress order: got %v, want %v", sequence, want)
	}
	if got.SuiteID != "nightly" || got.Stopped || len(got.Results) != 3 {
		t.Fatalf("unexpected summary: %+v", got)
	}
	if step := got.Results[0]; step.State != "failed" || step.Outcome == nil || step.Outcome.Result.Passed {
		t.Errorf("missing failed check verdict: %+v", step)
	}
	if step := got.Results[1]; step.State != "error" || step.Outcome != nil || step.Error != "not found" {
		t.Errorf("missing startup error: %+v", step)
	}
	if step := got.Results[2]; step.State != "passed" || step.Outcome == nil || !step.Outcome.Result.Passed {
		t.Errorf("missing passing verdict: %+v", step)
	}
	if len(runIDs) != 2 || runIDs[0] == "" || runIDs[1] == "" || runIDs[0] == runIDs[1] {
		t.Errorf("pool events need distinct monitored run ids: %v", runIDs)
	}
}

func TestSuiteReservesRunnerBetweenMembers(t *testing.T) {
	runner := &testRunner{}
	service := NewService(runner)
	var starts []string
	runner.start = func(id string) error {
		starts = append(starts, id)
		runner.emitter.Emit(EventCompleted, nil)
		return nil
	}
	service.SetEventEmitter(emitFunc(func(name string, data map[string]any) {
		if name != "scenario:suite-step" || data["index"] != 0 || data["step"].(testsuite.Step).State != "failed" {
			return
		}
		if !service.IsRunning() {
			t.Error("suite appears idle between scenarios")
		}
		if err := service.StartScenario("ordinary", nil); err == nil || !strings.Contains(err.Error(), "already running") {
			t.Errorf("ordinary run was not rejected as busy: %v", err)
		}
		if _, err := service.RunMonitoredSuite("rival", []testsuite.Item{suiteItem("other")}); err == nil || !strings.Contains(err.Error(), "already running") {
			t.Errorf("competing suite was not rejected as busy: %v", err)
		}
	}))
	if _, err := service.RunMonitoredSuite("nightly", []testsuite.Item{suiteItem("one"), suiteItem("two")}); err != nil {
		t.Fatal(err)
	}
	if err := service.StartScenario("ordinary", nil); err != nil {
		t.Fatalf("suite did not release the runner: %v", err)
	}
	if want := []string{"one", "two", "ordinary"}; !slices.Equal(starts, want) {
		t.Fatalf("unexpected starts: got %v, want %v", starts, want)
	}
}

func TestSuiteValidatesEveryMemberBeforeStarting(t *testing.T) {
	tooMany := make([]testsuite.Item, 51)
	for i := range tooMany {
		tooMany[i] = suiteItem(fmt.Sprintf("scenario-%d", i))
	}
	cases := []struct {
		name, suiteID string
		items         []testsuite.Item
		want          string
	}{
		{"missing suite id", " ", []testsuite.Item{suiteItem("one")}, "suite ID"},
		{"empty suite", "nightly", nil, "1 to 50"},
		{"too many", "nightly", tooMany, "1 to 50"},
		{"blank scenario", "nightly", []testsuite.Item{suiteItem("one"), suiteItem(" ")}, "scenario ID"},
		{"duplicate scenario", "nightly", []testsuite.Item{suiteItem("one"), suiteItem("one")}, "duplicate"},
		{"missing checks", "nightly", []testsuite.Item{suiteItem("one"), {ScenarioID: "two"}}, "at least one"},
		{"invalid expectation", "nightly", []testsuite.Item{suiteItem("one"), {ScenarioID: "two", Expectations: []string{"INVITE=999"}}}, "METHOD=CODE"},
		{"invalid gate", "nightly", []testsuite.Item{suiteItem("one"), {ScenarioID: "two", Gate: "invalid"}}, "two"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			runner := &testRunner{}
			service := NewService(runner)
			runner.start = func(id string) error {
				t.Errorf("invalid suite reached runner startup for %s", id)
				return errors.New("unexpected start")
			}
			if _, err := service.RunMonitoredSuite(tc.suiteID, tc.items); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("validation error: got %v, want %q", err, tc.want)
			}
		})
	}
}

type suiteLifecycleRunner struct {
	testRunner
	ctx     context.Context
	running atomic.Bool
	stop    func()
}

func (r *suiteLifecycleRunner) SetContext(ctx context.Context) { r.ctx = ctx }
func (r *suiteLifecycleRunner) IsRunning() bool                { return r.running.Load() }
func (r *suiteLifecycleRunner) StopScenario() error {
	r.stop()
	return nil
}

type suiteResult struct {
	summary testsuite.Summary
	err     error
}

func awaitSuiteValue[T any](t *testing.T, ready <-chan T) T {
	t.Helper()
	select {
	case got := <-ready:
		return got
	case <-time.After(2 * time.Second):
		t.Fatal("suite operation did not finish")
		var zero T
		return zero
	}
}

func startSuiteForTest(service *Service) <-chan suiteResult {
	result := make(chan suiteResult, 1)
	go func() {
		summary, err := service.RunMonitoredSuite("nightly", []testsuite.Item{suiteItem("active"), suiteItem("queued")})
		result <- suiteResult{summary, err}
	}()
	return result
}

func assertStoppedSuite(t *testing.T, result suiteResult) {
	t.Helper()
	if result.err != nil || !result.summary.Stopped || len(result.summary.Results) != 2 {
		t.Fatalf("unexpected stopped summary: %+v (%v)", result.summary, result.err)
	}
	steps := result.summary.Results
	if steps[0].State != "stopped" || steps[1].State != "not-run" || steps[1].Outcome != nil {
		t.Fatalf("stop did not preserve cancelled and queued states: %+v", steps)
	}
}

func TestSuiteStopCancelsOnlyMatchingSuiteAndSkipsQueue(t *testing.T) {
	runner := &suiteLifecycleRunner{}
	service := NewService(runner)
	started, stopEntered, queueMarked := make(chan struct{}), make(chan struct{}), make(chan struct{})
	releaseStop := make(chan struct{}, 1)
	service.SetEventEmitter(emitFunc(func(name string, data map[string]any) {
		if name == "scenario:suite-step" && data["index"] == 1 && data["step"].(testsuite.Step).State == "not-run" {
			close(queueMarked)
		}
	}))
	var stops atomic.Int32
	runner.start = func(id string) error {
		if id != "active" {
			t.Errorf("stopped suite started queued scenario: %s", id)
			return errors.New("unexpected start")
		}
		runner.running.Store(true)
		close(started)
		return nil
	}
	runner.stop = func() {
		if stops.Add(1) != 1 {
			t.Error("initiated runner stop more than once")
			return
		}
		close(stopEntered)
		runner.running.Store(false)
		runner.emitter.Emit(EventStopped, nil)
		<-releaseStop
	}
	defer close(releaseStop)
	done := startSuiteForTest(service)
	awaitSuiteValue(t, started)
	if err := service.StopSuite("unrelated"); err == nil || !strings.Contains(err.Error(), "active suite") {
		t.Fatalf("expected a mismatch error, got %v", err)
	}
	if err := service.StopScenario(); err == nil || !strings.Contains(err.Error(), "suite") {
		t.Fatalf("ordinary stop did not reject suite ownership: %v", err)
	}
	if got := stops.Load(); got != 0 {
		t.Fatalf("unrelated stop touched the runner %d times", got)
	}
	if err := service.StopSuite("nightly"); err != nil {
		t.Fatal(err)
	}
	awaitSuiteValue(t, stopEntered)
	awaitSuiteValue(t, queueMarked)
	if err := service.StopSuite("nightly"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := service.Shutdown(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("shutdown returned before the stopped member drained: %v", err)
	}
	releaseStop <- struct{}{}
	result := awaitSuiteValue(t, done)
	assertStoppedSuite(t, result)
	if outcome := result.summary.Results[0].Outcome; outcome == nil || outcome.Result.Execution != "stopped" {
		t.Fatalf("missing stopped verdict: %+v", outcome)
	}
	if got := stops.Load(); got != 1 {
		t.Fatalf("runner stop called %d times, want one", got)
	}
}

func TestSuiteShutdownCancelsStartupAndDrainsQueue(t *testing.T) {
	runner := &suiteLifecycleRunner{}
	service := NewService(runner)
	started := make(chan struct{})
	runner.start = func(id string) error {
		if id != "active" {
			t.Errorf("shutdown started queued scenario: %s", id)
			return errors.New("unexpected start")
		}
		close(started)
		<-runner.ctx.Done()
		return runner.ctx.Err()
	}
	runner.stop = func() { t.Error("called runner stop before startup succeeded") }
	done := startSuiteForTest(service)
	awaitSuiteValue(t, started)
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	if err := service.Shutdown(ctx); err != nil {
		t.Fatalf("shutdown did not wait for suite startup cancellation: %v", err)
	}
	assertStoppedSuite(t, awaitSuiteValue(t, done))
	if err := service.StartScenario("after-shutdown", nil); err == nil || !strings.Contains(err.Error(), "shutting down") {
		t.Fatalf("shutdown did not reject a new scenario: %v", err)
	}
}

func TestSuiteStopFromRunningProgressPreventsDial(t *testing.T) {
	runner := &testRunner{}
	service := NewService(runner)
	runner.start = func(id string) error {
		t.Errorf("stop before startup dialed %s", id)
		return errors.New("unexpected start")
	}
	service.SetEventEmitter(emitFunc(func(name string, data map[string]any) {
		if name == "scenario:suite-step" && data["step"].(testsuite.Step).State == "running" {
			if err := service.StopSuite("nightly"); err != nil {
				t.Error(err)
			}
		}
	}))
	assertStoppedSuite(t, awaitSuiteValue(t, startSuiteForTest(service)))
}
