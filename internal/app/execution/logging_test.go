package execution

import (
	"path/filepath"
	logs "teleflow/internal/adapters/sqlite/runlog"
	app "teleflow/internal/app/runlog"
	"testing"
)

func TestFailedSIPVerdictMarksLogRunFailed(t *testing.T) {
	store, err := logs.Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	runner := &testRunner{}
	service := NewService(runner)
	service.SetLogSink(store)
	runner.start = func(id string) error {
		runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	result, err := service.RunTest("s", []string{"INVITE=486"}, "")
	if err != nil || result.Passed {
		t.Fatalf("expected failed SIP verdict: %+v %v", result, err)
	}
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := store.ListRuns(t.Context(), app.RunFilter{Outcome: "failed"})
	if err != nil || len(p.Runs) != 1 {
		t.Fatalf("failed run not discoverable: %+v %v", p, err)
	}
}

func TestMonitoredTestOutcomeLinksItsLogRun(t *testing.T) {
	store, err := logs.Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	runner := &testRunner{}
	service := NewService(runner)
	service.SetLogSink(store)
	runner.start = func(id string) error {
		runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	outcome, err := service.RunMonitoredTest("s", []string{"INVITE=200"}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := store.ListRuns(t.Context(), app.RunFilter{ScenarioID: "s"})
	if err != nil || len(p.Runs) != 1 {
		t.Fatalf("runs: %+v %v", p, err)
	}
	if outcome.LogRunID == "" || outcome.LogRunID != p.Runs[0].ID {
		t.Fatalf("outcome log run %q, stored %q", outcome.LogRunID, p.Runs[0].ID)
	}
}
