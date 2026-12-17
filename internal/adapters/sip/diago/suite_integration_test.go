package diago

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"teleflow/internal/app/execution"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testsuite"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/version"
)

func TestMonitoredSuiteRunsSavedTemplatesInOrderOnWire(t *testing.T) {
	engine, repo, events := newTestEngine(t, 19900)
	service := execution.NewServiceWithHistory(engine, repo)
	service.SetEventEmitter(events)
	var items []testsuite.Item
	for i, expected := range []string{"INVITE=200", "INVITE=486", "INVITE=200"} {
		starter, err := templates.Build(templates.Request{Kind: templates.LocalDTMF, Name: fmt.Sprintf("Loopback %d", i+1)}, nextAvailableUDPPort(t))
		if err != nil {
			t.Fatal(err)
		}
		row, err := repo.CreateScenarioWithFlowData(t.Context(), "default", starter.Name, starter.FlowData)
		if err != nil {
			t.Fatal(err)
		}
		items = append(items, testsuite.Item{ScenarioID: row.ID, Expectations: []string{expected}})
	}

	summary, err := service.RunMonitoredSuite("local-suite", items)
	if err != nil || summary.Stopped || len(summary.Results) != len(items) {
		t.Fatalf("suite did not finish: %+v (%v)", summary, err)
	}
	started := events.GetEventsByName(EventStarted)
	if len(started) != len(items) {
		t.Fatalf("started %d scenarios, want %d", len(started), len(items))
	}
	for i, want := range []string{"passed", "failed", "passed"} {
		item, step := items[i], summary.Results[i]
		if step.ScenarioID != item.ScenarioID || step.State != want || step.Outcome == nil || step.Outcome.HistoryError != "" {
			t.Fatalf("step %d: %+v (expected %s)", i, step, want)
		}
		page, err := repo.ListTestRuns(t.Context(), item.ScenarioID, 0)
		if err != nil || len(page.Runs) != 1 || page.Runs[0].Verdict.Passed != (want == "passed") {
			t.Fatalf("step %d did not save its own verdict: %+v (%v)", i, page, err)
		}
		if started[i].Data["scenarioId"] != item.ScenarioID {
			t.Fatalf("started step %d out of order", i)
		}
	}
	if !slices.ContainsFunc(summary.Results[1].Outcome.Result.Checks, func(check sipcheck.Check) bool {
		return check.Code == 486 && slices.Contains(check.ObservedCodes, 200)
	}) {
		t.Fatal("the failed check did not observe the real 200 response")
	}
}

func TestLocalCallPassesSIPProtocolChecksOnWire(t *testing.T) {
	engine, repo, events := newTestEngine(t, 20200)
	service := execution.NewServiceWithHistory(engine, repo)
	service.SetEventEmitter(events)
	starter, err := templates.Build(templates.Request{Kind: templates.LocalDTMF, Name: "Protocol checks"}, nextAvailableUDPPort(t))
	if err != nil {
		t.Fatal(err)
	}
	row, err := repo.CreateScenarioWithFlowData(t.Context(), "default", starter.Name, starter.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	summary, err := service.RunMonitoredSuite("protocol", []testsuite.Item{{ScenarioID: row.ID, Expectations: []string{"INVITE=200"}, Gate: "problems<=0"}})
	if err != nil || len(summary.Results) != 1 || summary.Results[0].Outcome == nil {
		t.Fatalf("suite did not finish: %+v (%v)", summary, err)
	}
	result := summary.Results[0].Outcome.Result
	if summary.Results[0].State != "passed" || result.Metrics.SIPMessages < 6 || len(result.ProtocolChecks) != 0 {
		t.Fatalf("a clean local call must be checked message by message without problems: messages=%d problems=%+v gates=%+v",
			result.Metrics.SIPMessages, result.ProtocolChecks, result.Gates)
	}
}

func TestStarterSuiteRejectsEditedRouteBeforeDialingButOrdinarySuiteStillRuns(t *testing.T) {
	engine, repo, events := newTestEngine(t, 20100)
	service := execution.NewServiceWithHistory(engine, repo)
	service.SetEventEmitter(events)
	template, err := templates.Build(templates.Request{Kind: templates.LocalDTMF, Name: "Starter with an edited PBX route"}, nextAvailableUDPPort(t))
	if err != nil {
		t.Fatal(err)
	}
	scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", template.Name, template.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	item := testsuite.Item{ScenarioID: scenario.ID, Expectations: []string{"INVITE=200"}, LocalOnly: true}
	guarded, err := service.RunMonitoredSuite("starter-only", []testsuite.Item{item})
	if err != nil || len(guarded.Results) != 1 || guarded.Results[0].State != "error" ||
		len(events.GetEventsByName(EventStarted)) != 0 {
		t.Fatalf("expected starter to reject a trunk that dials outside its declared peers before startup: %+v (%v)", guarded, err)
	}
	item.LocalOnly = false
	ordinary, err := service.RunMonitoredSuite("ordinary", []testsuite.Item{item})
	if err != nil || len(ordinary.Results) != 1 || ordinary.Results[0].State != "passed" {
		t.Fatalf("ordinary suite must still run the same separately configured SIP route: %+v (%v)", ordinary, err)
	}

	key, date := version.LicensePublicKey, version.ReleaseDate
	t.Cleanup(func() { version.LicensePublicKey, version.ReleaseDate = key, date })
	version.LicensePublicKey = ""
	version.ReleaseDate = "2026-12-12"
	denied, err := service.RunMonitoredSuite("unlicensed", []testsuite.Item{item})
	if err != nil || len(denied.Results) != 1 || denied.Results[0].State != "error" ||
		!strings.Contains(denied.Results[0].Error, "TeleFlow Pro license") {
		t.Fatalf("ordinary network run must require a license: %+v (%v)", denied, err)
	}
	item.LocalOnly = true
	guarded, err = service.RunMonitoredSuite("unlicensed-starter", []testsuite.Item{item})
	if err != nil || len(guarded.Results) != 1 || guarded.Results[0].State != "error" ||
		!strings.Contains(guarded.Results[0].Error, "local-only scenarios") || len(events.GetEventsByName(EventStarted)) != 1 {
		t.Fatalf("local-only run must still reject an edited route: %+v (%v)", guarded, err)
	}
}
