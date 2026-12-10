package scenario

import (
	"path/filepath"
	"testing"

	"teleflow/internal/app/execution/testhistory"
)

func TestPinnedBaselineSurvivesReopenAndStaysWithinScenario(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "test-baseline.db")
	repo, err := NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = repo.Close() })
	lab, err := repo.CreateScenario(ctx, "default", "Lab")
	if err != nil {
		t.Fatal(err)
	}
	foreign, err := repo.CreateScenario(ctx, "default", "Other lab")
	if err != nil {
		t.Fatal(err)
	}
	save := func(scenarioID, execution string, passed bool) int64 {
		t.Helper()
		if err := repo.SaveTestRun(ctx, testhistory.Run{ScenarioID: scenarioID, Revision: "fixture", Verdict: testhistory.Verdict{Passed: passed, Execution: execution}}); err != nil {
			t.Fatal(err)
		}
		page, err := repo.ListTestRuns(ctx, scenarioID, 0)
		if err != nil {
			t.Fatal(err)
		}
		return page.Runs[0].ID
	}
	baseline := save(lab.ID, "completed", true)
	if err := repo.SetTestBaseline(ctx, lab.ID, baseline); err != nil {
		t.Fatal(err)
	}
	failed := save(lab.ID, "completed", false)
	stopped := save(lab.ID, "stopped", false)
	foreignRun := save(foreign.ID, "completed", true)
	for _, candidate := range []int64{failed, stopped, foreignRun, -1} {
		if err := repo.SetTestBaseline(ctx, lab.ID, candidate); err == nil {
			t.Fatalf("accepted invalid baseline %d", candidate)
		}
	}
	for range testRunPageSize {
		if err := repo.SaveTestRun(ctx, testhistory.Run{ScenarioID: lab.ID, Revision: "newer"}); err != nil {
			t.Fatal(err)
		}
	}
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	repo = reopened
	page, err := repo.ListTestRuns(ctx, lab.ID, 0)
	if err != nil || page.PinnedBaseline == nil || page.PinnedBaseline.ID != baseline || page.NextBefore <= baseline {
		t.Fatalf("pinned run outside the latest page: %+v, err=%v", page, err)
	}
	page, err = repo.ListTestRuns(ctx, foreign.ID, 0)
	if err != nil || page.PinnedBaseline != nil {
		t.Fatalf("other scenario inherited the pin: %+v, err=%v", page, err)
	}
	if err := repo.SetTestBaseline(ctx, lab.ID, 0); err != nil {
		t.Fatal(err)
	}
	page, err = repo.ListTestRuns(ctx, lab.ID, 0)
	if err != nil || page.PinnedBaseline != nil {
		t.Fatalf("pin was not cleared: %+v, err=%v", page, err)
	}
	if err := repo.SetTestBaseline(ctx, lab.ID, baseline); err != nil {
		t.Fatal(err)
	}
	if err := repo.DeleteScenario(ctx, lab.ID); err != nil {
		t.Fatal(err)
	}
	page, err = repo.ListTestRuns(ctx, lab.ID, 0)
	if err != nil || page.PinnedBaseline != nil || len(page.Runs) != 0 {
		t.Fatalf("deleted scenario left a pin or runs: %+v, err=%v", page, err)
	}
}
