package main

import (
	"bytes"
	"database/sql"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"
	logs "teleflow/internal/adapters/sqlite/runlog"
	scenarios "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/app/execution/testhistory"
)

func TestLogsCommandKeepsHistoryBaselineLogsWhenOpening(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "scenarios.db")
	repo, err := scenarios.NewRepository(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	scenario, err := repo.CreateScenario(t.Context(), "default", "Baseline")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	testRunID, err := repo.SaveTestRunWithID(t.Context(), testhistory.Run{ScenarioID: scenario.ID, StartedAt: now, FinishedAt: now, Verdict: testhistory.Verdict{Passed: true, Execution: "completed"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.SetTestBaseline(t.Context(), scenario.ID, testRunID); err != nil {
		t.Fatal(err)
	}
	repo.Close()
	logPath := filepath.Join(dir, "logs.db")
	store, err := logs.Open(logPath)
	if err != nil {
		t.Fatal(err)
	}
	store.Close()
	db, err := sql.Open(sqliteshim.ShimName, (&url.URL{Scheme: "file", Path: filepath.ToSlash(logPath)}).String())
	if err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-40 * 24 * time.Hour).UnixMilli()
	for id, linked := range map[string]int64{"baseline-log": testRunID, "expired-log": testRunID + 100} {
		if _, err := db.Exec(`INSERT INTO runs(id,kind,scenario_id,test_run_id,started_at,finished_at,outcome) VALUES(?,?,?,?,?,?,?)`, id, "test", scenario.ID, linked, old, old+1000, "completed"); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	var out, stderr bytes.Buffer
	if code := newCLI(&out, &stderr).execute([]string{"logs", "list", "--db", dbPath}); code != 0 {
		t.Fatalf("exit %d: %s", code, stderr.String())
	}
	if !strings.Contains(out.String(), "baseline-log") {
		t.Fatalf("baseline run log deleted when the CLI opened logs.db:\n%s", out.String())
	}
	if strings.Contains(out.String(), "expired-log") {
		t.Fatalf("expired run log kept:\n%s", out.String())
	}
}
