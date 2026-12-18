package main

import (
	"path/filepath"
	"testing"
	"time"

	logsqlite "teleflow/internal/adapters/sqlite/runlog"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/runlog"
)

func TestHistoryBaselineProtectsItsRunLogFromRetention(t *testing.T) {
	dir := t.TempDir()
	repo, err := scenariosqlite.NewRepository(filepath.Join(dir, "scenarios.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	scenario, err := repo.CreateScenario(t.Context(), "default", "Baseline")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	testRunID, err := repo.SaveTestRunWithID(t.Context(), testhistory.Run{ScenarioID: scenario.ID, StartedAt: now.UnixMilli(), FinishedAt: now.UnixMilli(), Verdict: testhistory.Verdict{Passed: true, Execution: "completed"}})
	if err != nil {
		t.Fatal(err)
	}
	store, err := logsqlite.Open(filepath.Join(dir, "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	run := runlog.Run{ID: "baseline-log", Kind: "test", ScenarioID: scenario.ID, StartedAt: now.UnixMilli(), Outcome: "running"}
	store.Start(run)
	run.Outcome, run.TestRunID, run.FinishedAt = "completed", testRunID, now.Add(time.Second).UnixMilli()
	store.Finish(run, testhistory.Verdict{Passed: true, Execution: "completed"})
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	a := &App{ctx: t.Context(), scenarioRepo: repo, logStore: store}
	if err := a.SetScenarioTestBaseline(scenario.ID, testRunID); err != nil {
		t.Fatal(err)
	}
	later := now.Add(40 * 24 * time.Hour)
	for _, limit := range []struct {
		at    time.Time
		age   time.Duration
		bytes int64
	}{{later, 30 * 24 * time.Hour, 1 << 40}, {now, 3650 * 24 * time.Hour, 0}} {
		if err := store.Retain(t.Context(), limit.at, limit.age, limit.bytes); err != nil {
			t.Fatal(err)
		}
		got, err := store.GetRun(t.Context(), "baseline-log")
		if err != nil {
			t.Fatalf("baseline run log deleted by retention %+v: %v", limit, err)
		}
		if got.Pinned {
			t.Fatal("history baseline changed the manual pin")
		}
	}
	if err := a.SetScenarioTestBaseline(scenario.ID, 0); err != nil {
		t.Fatal(err)
	}
	if err := store.Retain(t.Context(), later, 30*24*time.Hour, 1<<40); err != nil {
		t.Fatal(err)
	}
	if _, err := store.GetRun(t.Context(), "baseline-log"); err == nil {
		t.Fatal("run log stayed protected after the baseline was cleared")
	}
}
