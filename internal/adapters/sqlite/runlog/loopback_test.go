package runlog_test

import (
	"net"
	"path/filepath"
	"strings"
	"teleflow/internal/adapters/sip/diago"
	logs "teleflow/internal/adapters/sqlite/runlog"
	scenarios "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/app/execution"
	app "teleflow/internal/app/runlog"
	"teleflow/internal/app/scenario/templates"
	"testing"
)

func TestServiceLoopbackSIPLadderSurvivesReopen(t *testing.T) {
	dir := t.TempDir()
	repo, err := scenarios.NewRepository(filepath.Join(dir, "scenarios.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	socket, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := socket.LocalAddr().(*net.UDPAddr).Port
	socket.Close()
	starter, err := templates.Build(templates.Request{Kind: templates.LocalDTMF, Name: "Durable loopback"}, port)
	if err != nil {
		t.Fatal(err)
	}
	row, err := repo.CreateScenarioWithFlowData(t.Context(), "default", starter.Name, starter.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "logs.db")
	store, err := logs.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	service := execution.NewServiceWithHistory(diago.NewEngine(repo), repo)
	service.SetContext(t.Context())
	service.SetLogSink(store)
	outcome, err := service.RunMonitoredTest(row.ID, []string{"INVITE=200"}, "", "test-history", nil)
	if err != nil || !outcome.Result.Passed {
		t.Fatalf("loopback: %+v %v", outcome, err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = logs.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	page, err := store.ListRuns(t.Context(), app.RunFilter{ScenarioID: row.ID})
	if err != nil || len(page.Runs) != 1 {
		t.Fatalf("reopened run: %+v %v", page, err)
	}
	run := page.Runs[0]
	if run.Kind != "test" || run.TestRunID == 0 || run.Outcome != "completed" || run.ScenarioName != starter.Name || run.FinishedAt < run.StartedAt {
		t.Fatalf("metadata: %+v", run)
	}
	events, err := store.QueryEvents(t.Context(), run.ID, app.EventFilter{Limit: 2000})
	if err != nil {
		t.Fatal(err)
	}
	invite, bye := false, false
	rawCount := 0
	for _, e := range events.Events {
		if e.SIPMessage == nil {
			continue
		}
		if e.SIPMessage["method"] == "INVITE" {
			invite = true
		}
		if e.SIPMessage["method"] == "BYE" {
			bye = true
		}
		if e.SIPMessage["hasRaw"] == true {
			raw, err := store.RawMessage(t.Context(), run.ID, e.Sequence)
			if err != nil || !strings.Contains(raw, "SIP/2.0") {
				t.Fatalf("raw missing: %s %v", raw, err)
			}
			rawCount++
		}
	}
	if !invite || !bye || rawCount < 6 {
		t.Fatalf("missing real ladder: INVITE=%v BYE=%v raw=%d", invite, bye, rawCount)
	}
}
