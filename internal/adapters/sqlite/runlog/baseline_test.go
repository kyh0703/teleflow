package runlog

import (
	"path/filepath"
	"testing"
	"time"

	app "teleflow/internal/app/runlog"
)

func finishTestRun(t *testing.T, s *Store, id string, testRunID int64) {
	t.Helper()
	started := time.Now()
	r := app.Run{ID: id, Kind: "test", StartedAt: started.UnixMilli(), Outcome: "running"}
	s.Start(r)
	r.Outcome, r.TestRunID, r.FinishedAt = "completed", testRunID, started.Add(time.Second).UnixMilli()
	s.Finish(r, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func TestBaselineRunsSurviveAgeAndSizeRetentionWithoutBeingPinned(t *testing.T) {
	s := openTemp(t)
	finishTestRun(t, s, "baseline", 7)
	finishTestRun(t, s, "other", 8)
	if err := s.SetBaselines(t.Context(), []int64{7}); err != nil {
		t.Fatal(err)
	}
	later := time.Now().Add(40 * 24 * time.Hour)
	if err := s.Retain(t.Context(), later, 30*24*time.Hour, 1<<40); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetRun(t.Context(), "other"); err == nil {
		t.Fatal("expired non-baseline run survived")
	}
	if err := s.Retain(t.Context(), time.Now(), 3650*24*time.Hour, 0); err != nil {
		t.Fatal(err)
	}
	run, err := s.GetRun(t.Context(), "baseline")
	if err != nil {
		t.Fatalf("baseline run deleted by retention: %v", err)
	}
	if run.Pinned {
		t.Fatal("baseline protection changed the manual pin")
	}
	if err := s.SetBaselines(t.Context(), nil); err != nil {
		t.Fatal(err)
	}
	if err := s.Retain(t.Context(), later, 30*24*time.Hour, 1<<40); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetRun(t.Context(), "baseline"); err == nil {
		t.Fatal("run kept after it stopped being a baseline")
	}
}

func TestOpenProtectsBaselinesBeforeInitialRetention(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-40 * 24 * time.Hour).UnixMilli()
	for id, testRunID := range map[string]int64{"baseline": 7, "other": 8} {
		if _, err := s.db.Exec(`INSERT INTO runs(id,kind,test_run_id,started_at,finished_at,outcome) VALUES(?,?,?,?,?,?)`, id, "test", testRunID, old, old+1000, "completed"); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path, WithBaselines([]int64{7}))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.GetRun(t.Context(), "baseline"); err != nil {
		t.Fatalf("baseline run deleted when the store opened: %v", err)
	}
	if _, err := s.GetRun(t.Context(), "other"); err == nil {
		t.Fatal("expired non-baseline run survived the open-time retention")
	}
}

func TestOpenAcceptsRelativePaths(t *testing.T) {
	t.Chdir(t.TempDir())
	s, err := Open(filepath.Join("logs", "..", "logs.db"))
	if err != nil {
		t.Fatalf("relative logs.db path rejected: %v", err)
	}
	defer s.Close()
	finishTestRun(t, s, "relative", 1)
	if _, err := s.GetRun(t.Context(), "relative"); err != nil {
		t.Fatal(err)
	}
}
