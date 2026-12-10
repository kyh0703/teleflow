package execution

import (
	"path/filepath"
	logs "teleflow/internal/adapters/sqlite/runlog"
	app "teleflow/internal/app/runlog"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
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

func TestServicePersistsSeriesOutsideEvents(t *testing.T) {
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
		runner.emitter.Emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: "pool", TargetCPS: 5}})
		runner.emitter.Emit(EventRTPQuality, map[string]any{"instanceId": "caller", "callId": "call", "rtpQuality": rtpquality.Sample{Received: 98, Lost: 2, ExpectedForLoss: 100, MOS: new(4.1)}})
		runner.emitter.Emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: "pool", ElapsedMS: 1000, TargetCPS: 5, Started: 5, Final: true}})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	if _, err := service.RunTest("s", []string{"INVITE=200"}, ""); err != nil {
		t.Fatal(err)
	}
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := store.ListRuns(t.Context(), app.RunFilter{})
	if err != nil || len(p.Runs) != 1 {
		t.Fatalf("runs: %+v %v", p, err)
	}
	series, err := store.Series(t.Context(), p.Runs[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(series.Pool) != 2 || !series.Pool[1].Final || series.Pool[1].Started != 5 || len(series.RTP) != 1 || series.RTP[0].Lost != 2 || *series.RTP[0].MOS != 4.1 {
		t.Fatalf("series not persisted: %+v", series)
	}
	events, err := store.QueryEvents(t.Context(), p.Runs[0].ID, app.EventFilter{})
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range events.Events {
		if e.Kind != "lifecycle" {
			t.Fatalf("series leaked into events: %+v", e)
		}
	}
}
