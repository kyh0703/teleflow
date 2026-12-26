package execution

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"testing"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
)

func TestMonitoredRunStoresSummaryAndKeepsVerdictOnDiskError(t *testing.T) {
	ctx := t.Context()
	repo, err := scenariosqlite.NewRepository(filepath.Join(t.TempDir(), "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	scn, err := repo.CreateScenario(ctx, "default", "saved run")
	if err != nil {
		repo.Close()
		t.Fatal(err)
	}
	runner := &testRunner{}
	service := NewServiceWithHistory(runner, repo)
	runner.start = func(id string) error {
		runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id, "scenarioRevision": "fingerprint"})
		runner.emitter.Emit(EventActionLog, map[string]any{"source": "sip", "sipMessage": map[string]any{
			"direction": "received", "messageType": "response", "method": "INVITE", "responseCode": 486,
		}})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	first, err := service.RunMonitoredTest(scn.ID, []string{"INVITE=486"}, "", "recorded", nil)
	if err != nil || first.HistoryError != "" || !first.Result.Passed {
		t.Fatal(first, err)
	}
	page, err := service.ListTestRuns(ctx, scn.ID, 0)
	if err != nil || len(page.Runs) != 1 {
		t.Fatal(page, err)
	}
	if run := page.Runs[0]; run.Revision != "fingerprint" || !run.Verdict.Passed || run.FinishedAt < run.StartedAt || run.Verdict.Checks[0].Code != 486 {
		t.Fatalf("incorrect persisted verdict: %+v", run)
	}
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}
	second, err := service.RunMonitoredTest(scn.ID, []string{"INVITE=486"}, "", "disk-unavailable", nil)
	if err != nil || second.HistoryError == "" || !second.Result.Passed {
		t.Fatalf("store error hid test result: %+v (%v)", second, err)
	}
}

func TestMonitoredHistoryPersistsBoundedProtocolEvidenceWithoutRaw(t *testing.T) {
	repo, err := scenariosqlite.NewRepository(filepath.Join(t.TempDir(), "history.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	scenario, err := repo.CreateScenario(t.Context(), "default", "protocol history")
	if err != nil {
		t.Fatal(err)
	}
	runner := &testRunner{}
	service := NewServiceWithHistory(runner, repo)
	runner.start = func(id string) error {
		for i := range 102 {
			branch := "z9hG4bK-1"
			if i == 0 {
				branch = "invalid-branch"
			}
			raw := fmt.Sprintf("SIP/2.0 %d Test\r\nVia: SIP/2.0/UDP example.com;branch=%s\r\nFrom: <sip:a@example.com>;tag=1\r\nTo: <sip:b@example.com>\r\nContact: <sip:b@example.com>\r\nCall-ID: dialog-%d\r\nCSeq: 1 INVITE\r\nAuthorization: Digest response=\"private-secret\"\r\nContent-Length: 0\r\n\r\n", 200+i, branch, i)
			runner.emitter.Emit(EventActionLog, map[string]any{"source": "sip", "instanceId": "caller", "sipMessage": map[string]any{"direction": "received", "raw": raw}})
		}
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	outcome, err := service.RunMonitoredTest(scenario.ID, nil, "problems<=0", "recorded", nil)
	if err != nil || outcome.HistoryError != "" {
		t.Fatalf("run failed: %+v, %v", outcome, err)
	}
	page, err := service.ListTestRuns(t.Context(), scenario.ID, 0)
	if err != nil || len(page.Runs) != 1 {
		t.Fatalf("history unavailable: %+v, %v", page, err)
	}
	data, err := json.Marshal(page.Runs[0].Verdict)
	if err != nil {
		t.Fatal(err)
	}
	var stored struct {
		Metrics struct {
			SIPMessages int `json:"sipMessages"`
			SIPProblems int `json:"sipProblems"`
			Dropped     int `json:"protocolKindsDropped"`
		} `json:"metrics"`
		Problems []map[string]any `json:"protocolChecks"`
	}
	if err := json.Unmarshal(data, &stored); err != nil {
		t.Fatal(err)
	}
	if len(stored.Problems) != 100 || stored.Metrics.SIPMessages != 102 || stored.Metrics.SIPProblems != 103 || stored.Metrics.Dropped != 3 {
		t.Fatalf("protocol history lost bounded evidence or metrics: %s", data)
	}
	first := stored.Problems[0]
	if first["direction"] != "received" || first["message"] != "200 (INVITE)" || first["count"] != float64(1) || first["callId"] != "dialog-0" || first["instance"] != "caller" || first["problem"] != "Via: branch does not start with z9hG4bK" || first["example"] != "invalid-branch" {
		t.Fatalf("protocol history lost problem fields: %v", first)
	}
	for _, problem := range stored.Problems {
		if _, present := problem["raw"]; present {
			t.Fatal("history persisted raw SIP data")
		}
	}
}
