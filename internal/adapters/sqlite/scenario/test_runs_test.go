package scenario

import (
	"encoding/json"
	"path/filepath"
	"testing"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testhistory"
)

func TestTestRunsPersistAcrossReopenAndPageWithinScenario(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "history.db")
	repo, err := NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	one, err := repo.CreateScenario(ctx, "default", "primary")
	if err != nil {
		t.Fatal(err)
	}
	two, err := repo.CreateScenario(ctx, "default", "other")
	if err != nil {
		t.Fatal(err)
	}
	for i := range 27 {
		p95 := float64(i)
		run := testhistory.Run{ScenarioID: one.ID, StartedAt: 1000, FinishedAt: 2000, Revision: "fixture",
			Verdict: testhistory.Verdict{Passed: i != 26, Execution: "completed", Metrics: sipcheck.Metrics{P95: &p95}}}
		if err := repo.SaveTestRun(ctx, run); err != nil {
			t.Fatal(err)
		}
	}
	if err := repo.SaveTestRun(ctx, testhistory.Run{ScenarioID: two.ID, Revision: "other"}); err != nil {
		t.Fatal(err)
	}
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}
	repo, err = NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	first, err := repo.ListTestRuns(ctx, one.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Runs) != 25 || first.NextBefore == 0 || first.Runs[0].Verdict.Passed || first.Runs[0].Verdict.Metrics.P95 == nil ||
		*first.Runs[0].Verdict.Metrics.P95 != 26 || first.Runs[0].Revision != "fixture" {
		t.Fatalf("latest result not preserved: %+v", first)
	}
	older, err := repo.ListTestRuns(ctx, one.ID, first.NextBefore)
	if err != nil {
		t.Fatal(err)
	}
	if len(older.Runs) != 2 || older.NextBefore != 0 || *older.Runs[0].Verdict.Metrics.P95 != 1 || *older.Runs[1].Verdict.Metrics.P95 != 0 {
		t.Fatalf("older page lost or duplicated results: %+v", older)
	}
	other, err := repo.ListTestRuns(ctx, two.ID, 0)
	if err != nil || len(other.Runs) != 1 || other.Runs[0].Revision != "other" {
		t.Fatalf("scenario isolation: %+v (%v)", other, err)
	}
	if err := repo.DeleteScenario(ctx, one.ID); err != nil {
		t.Fatal(err)
	}
	deleted, err := repo.ListTestRuns(ctx, one.ID, 0)
	if err != nil || len(deleted.Runs) != 0 {
		t.Fatalf("deleted scenario history still accessible: %+v (%v)", deleted, err)
	}
}

func TestRecentRunsUsesCurrentScenarioNamesAndPreservesMissingMetrics(t *testing.T) {
	ctx := t.Context()
	repo, err := NewRepository(filepath.Join(t.TempDir(), "dashboard.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	main, err := repo.CreateScenario(ctx, "default", "Original")
	if err != nil {
		t.Fatal(err)
	}
	other, err := repo.CreateScenario(ctx, "default", "IVR")
	if err != nil {
		t.Fatal(err)
	}
	for i := range 14 {
		run := testhistory.Run{ScenarioID: main.ID, FinishedAt: int64(i + 1), Verdict: testhistory.Verdict{Passed: true}}
		if err := repo.SaveTestRun(ctx, run); err != nil {
			t.Fatal(err)
		}
	}
	p95 := 0.0
	if err := repo.SaveTestRun(ctx, testhistory.Run{ScenarioID: other.ID, FinishedAt: 15, Verdict: testhistory.Verdict{Execution: "stopped", Metrics: sipcheck.Metrics{P95: &p95}}}); err != nil {
		t.Fatal(err)
	}
	if err := repo.RenameScenario(ctx, main.ID, "Renamed PBX"); err != nil {
		t.Fatal(err)
	}
	recent, err := repo.ListRecentTestRuns(ctx, "default")
	if err != nil {
		t.Fatal(err)
	}
	if len(recent) != 12 || recent[0].ScenarioName != "IVR" || recent[0].Execution != "stopped" || recent[0].P95 == nil || *recent[0].P95 != 0 {
		t.Fatalf("latest stopped run or measured zero missing: %+v", recent)
	}
	if recent[1].ScenarioName != "Renamed PBX" || recent[1].ScenarioID != main.ID || recent[1].P95 != nil || recent[11].FinishedAt != 4 {
		t.Fatalf("unexpected dashboard history: %+v", recent)
	}
}

func TestProtocolHistoryPreservesExamplesAcrossReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "protocol.db")
	repo, err := NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	scenario, err := repo.CreateScenario(t.Context(), "default", "protocol history")
	if err != nil {
		repo.Close()
		t.Fatal(err)
	}
	var verdict testhistory.Verdict
	if err := json.Unmarshal([]byte(`{"passed":false,"execution":"completed","metrics":{"sipMessages":4,"sipProblems":2,"protocolKindsDropped":3},"protocolChecks":[{"direction":"received","message":"200 (INVITE)","problem":"SDP: invalid direction","count":2,"callId":"dialog","instance":"caller","example":"a=invalid"}]}`), &verdict); err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveTestRun(t.Context(), testhistory.Run{ScenarioID: scenario.ID, Verdict: verdict}); err != nil {
		t.Fatal(err)
	}
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}
	repo, err = NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	page, err := repo.ListTestRuns(t.Context(), scenario.ID, 0)
	if err != nil || len(page.Runs) != 1 {
		t.Fatalf("history unavailable: %+v, %v", page, err)
	}
	data, err := json.Marshal(page.Runs[0].Verdict)
	if err != nil {
		t.Fatal(err)
	}
	var stored struct {
		Problems []struct {
			Direction string `json:"direction"`
			Message   string `json:"message"`
			Problem   string `json:"problem"`
			Count     int    `json:"count"`
			CallID    string `json:"callId"`
			Instance  string `json:"instance"`
			Example   string `json:"example"`
		} `json:"protocolChecks"`
	}
	if err := json.Unmarshal(data, &stored); err != nil {
		t.Fatal(err)
	}
	if len(stored.Problems) != 1 {
		t.Fatalf("history dropped protocol evidence: %s", data)
	}
	p := stored.Problems[0]
	if p.Direction != "received" || p.Message != "200 (INVITE)" || p.Problem != "SDP: invalid direction" || p.Count != 2 || p.CallID != "dialog" || p.Instance != "caller" || p.Example != "a=invalid" {
		t.Fatalf("history corrupted problem evidence: %+v", p)
	}
	if m := page.Runs[0].Verdict.Metrics; m.SIPMessages != 4 || m.SIPProblems != 2 || m.ProtocolKindsDropped != 3 {
		t.Fatalf("history corrupted protocol metrics: %+v", m)
	}
}
