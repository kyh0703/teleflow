package scenario

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/core/execution/rtpquality"
)

func dashboardRepository(t *testing.T) *Repository {
	t.Helper()
	repo, err := NewRepository(filepath.Join(t.TempDir(), "dashboard.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := repo.Close(); err != nil {
			t.Error(err)
		}
	})
	return repo
}

func TestTestDashboardRollingWindows(t *testing.T) {
	repo := dashboardRepository(t)
	const now = 1_800_123_456_789
	for _, tc := range []struct {
		name  string
		hours int
		count int
		width int64
	}{
		{"day", 24, 24, 3_600_000},
		{"week", 168, 7, 86_400_000},
		{"month", 720, 30, 86_400_000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d, err := repo.GetTestDashboard(t.Context(), "default", tc.hours, now)
			if err != nil {
				t.Fatal(err)
			}
			from := now - int64(tc.count)*tc.width
			if d.From != from || d.To != now || len(d.Buckets) != tc.count {
				t.Fatalf("unexpected rolling window: %+v", d)
			}
			for i, bucket := range d.Buckets {
				if bucket != (testhistory.DashboardBucket{Start: from + int64(i)*tc.width}) {
					t.Fatalf("unexpected empty bucket %d: %+v", i, bucket)
				}
			}
			if d.WorstP95 != nil || d.LowestMOS != nil || d.Recent == nil || d.Failures == nil || len(d.Recent)+len(d.Failures) != 0 {
				t.Fatalf("missing measurements must be null and lists empty: %+v", d)
			}
		})
	}
}

func TestTestDashboardCountsOnlyInWindowProjectRuns(t *testing.T) {
	repo := dashboardRepository(t)
	ctx := t.Context()
	if _, err := repo.db.NewRaw(`INSERT INTO projects (id, name) VALUES ('other', 'Other')`).Exec(ctx); err != nil {
		t.Fatal(err)
	}
	create := func(project, name string) string {
		t.Helper()
		s, err := repo.CreateScenario(ctx, project, name)
		if err != nil {
			t.Fatal(err)
		}
		return s.ID
	}
	one, two := create("default", "First"), create("default", "Second")
	other, deleted := create("other", "Hidden"), create("default", "Deleted")
	const now = 1_800_123_456_789
	hour := time.Hour.Milliseconds()
	from := now - 24*hour
	pass := testhistory.Verdict{Passed: true, Execution: "completed", Metrics: sipcheck.Metrics{
		Attempted: 4, Answered: 4, SIPProblems: 1, P95: new(31.5), RTP: rtpquality.Metrics{MOS: new(3.1)},
	}}
	fail := testhistory.Verdict{Execution: "failed", Error: "private diagnostic", Metrics: sipcheck.Metrics{
		Attempted: 3, Answered: 1, SIPProblems: 2, P95: new(63.5), RTP: rtpquality.Metrics{MOS: new(4.2)},
	}}
	stop := testhistory.Verdict{Execution: "stopped", Metrics: sipcheck.Metrics{
		Attempted: 99, Answered: 99, SIPProblems: 99, P95: new(999.0), RTP: rtpquality.Metrics{MOS: new(1.0)},
	}}
	for _, run := range []testhistory.Run{
		{ScenarioID: one, FinishedAt: now, Verdict: stop},
		{ScenarioID: two, FinishedAt: from + hour, Verdict: fail},
		{ScenarioID: one, FinishedAt: from, Verdict: pass},
		{ScenarioID: one, FinishedAt: from - 1, Verdict: fail},
		{ScenarioID: one, FinishedAt: now + 1, Verdict: fail},
		{ScenarioID: deleted, FinishedAt: now, Verdict: fail},
		{ScenarioID: other, FinishedAt: now, Verdict: fail},
	} {
		if err := repo.SaveTestRun(ctx, run); err != nil {
			t.Fatal(err)
		}
	}
	if err := repo.DeleteScenario(ctx, deleted); err != nil {
		t.Fatal(err)
	}
	if err := repo.RenameScenario(ctx, two, "Renamed"); err != nil {
		t.Fatal(err)
	}
	d, err := repo.GetTestDashboard(ctx, "default", 24, now)
	if err != nil {
		t.Fatal(err)
	}
	if d.Passed != 1 || d.Failed != 1 || d.Stopped != 1 || d.Buckets[0].Passed != 1 || d.Buckets[1].Failed != 1 || d.Buckets[23].Stopped != 1 {
		t.Fatalf("unexpected window counts: %+v", d)
	}
	if d.Attempted != 7 || d.Answered != 5 || d.SIPProblems != 3 || d.WorstP95 == nil || *d.WorstP95 != 63.5 || d.LowestMOS == nil || *d.LowestMOS != 3.1 {
		t.Fatalf("unexpected non-stopped metrics: %+v", d)
	}
	if len(d.Recent) != 3 || d.Recent[0].Execution != "stopped" || len(d.Failures) != 1 || d.Failures[0].ScenarioID != two || d.Failures[0].ScenarioName != "Renamed" {
		t.Fatalf("unexpected project history: %+v", d)
	}
	data, err := json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "private diagnostic") {
		t.Fatal("dashboard exposed the full verdict")
	}
}

func TestTestDashboardFailuresSurviveRecentPassingRuns(t *testing.T) {
	repo := dashboardRepository(t)
	ctx := t.Context()
	s, err := repo.CreateScenario(ctx, "default", "PBX")
	if err != nil {
		t.Fatal(err)
	}
	for i := range 6 {
		row := testRunRecord{ScenarioID: s.ID, FinishedAt: 100 - int64(i), Payload: []byte(`{"passed":false,"execution":"completed"}`)}
		if _, err := repo.db.NewInsert().Model(&row).Exec(ctx); err != nil {
			t.Fatal(err)
		}
	}
	var latest int64
	for range 12 {
		latest, err = repo.SaveTestRunWithID(ctx, testhistory.Run{ScenarioID: s.ID, FinishedAt: 200, Verdict: testhistory.Verdict{
			Passed: true, Execution: "completed", Metrics: sipcheck.Metrics{P95: new(0.0), ASR: new(0.0)},
		}})
		if err != nil {
			t.Fatal(err)
		}
	}
	d, err := repo.GetTestDashboard(ctx, "default", 168, 201)
	if err != nil {
		t.Fatal(err)
	}
	if d.Passed != 12 || d.Failed != 6 || d.Buckets[6].Failed != 6 || len(d.Recent) != 8 || len(d.Failures) != 5 {
		t.Fatalf("window or lists truncated incorrectly: %+v", d)
	}
	if d.WorstP95 == nil || *d.WorstP95 != 0 || d.LowestMOS != nil {
		t.Fatalf("missing measurement mistaken for zero: %+v", d)
	}
	for i, run := range d.Recent {
		if run.ID != latest-int64(i) || !run.Passed || run.P95 == nil || *run.P95 != 0 || run.ASR == nil || *run.ASR != 0 {
			t.Fatalf("unexpected tied result at %d: %+v", i, run)
		}
	}
	for i, run := range d.Failures {
		if run.FinishedAt != 100-int64(i) || run.Passed || run.ASR != nil || run.P95 != nil || run.MOS != nil {
			t.Fatalf("unexpected legacy failure at %d: %+v", i, run)
		}
	}
}

func TestTestDashboardRejectsInvalidWindowAndPropagatesCancellation(t *testing.T) {
	repo := dashboardRepository(t)
	if _, err := repo.GetTestDashboard(t.Context(), "default", 48, 0); err == nil {
		t.Fatal("unsupported window was accepted")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := repo.GetTestDashboard(ctx, "default", 24, 0); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected canceled dashboard request, got %v", err)
	}
}
