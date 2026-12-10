package main

import (
	"bytes"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"time"

	logs "teleflow/internal/adapters/sqlite/runlog"
	appexecution "teleflow/internal/app/execution"
	app "teleflow/internal/app/runlog"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func seedComparedRuns(t *testing.T, path string) {
	t.Helper()
	s, err := logs.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	for i, runID := range []string{"run-base", "run-other"} {
		run := app.Run{ID: runID, Kind: "cli", ScenarioID: "s1", ScenarioName: "Regression", StartedAt: now + int64(i)*1000, Outcome: "running"}
		s.Start(run)
		seq := int64(0)
		sip := func(callID, direction, method string, code int) {
			seq++
			m := map[string]any{"direction": direction, "method": method, "callId": callID, "from": "100", "to": "200"}
			if code > 0 {
				m["responseCode"] = code
			}
			s.Append(app.Entry{RunID: runID, SIPCallID: callID, Raw: method, Event: app.Event{Sequence: seq, Timestamp: run.StartedAt + seq, Kind: "sip", Level: "info", Source: "action", InstanceID: "caller", Message: method, SIPMessage: m}})
		}
		final := 200
		if runID == "run-other" {
			final = 486
		}
		sip(runID+"-call-1", "sent", "INVITE", 0)
		sip(runID+"-call-1", "received", "INVITE", final)
		sip(runID+"-call-2", "sent", "INVITE", 0)
		sip(runID+"-call-2", "received", "INVITE", 200)
		run.Outcome, run.FinishedAt = "completed", run.StartedAt+500
		s.Finish(run, nil)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestLogsSearchFindsCallsAcrossRuns(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	seedComparedRuns(t, path)

	code, out, errOut := runCLI(t, "logs", "search", "call-1", "--log-db", path, "--json")
	var hits []app.CallHit
	if code != exitSuccess || json.Unmarshal([]byte(out), &hits) != nil || len(hits) != 2 || hits[0].Run.ID != "run-other" || hits[0].Call.FinalCode != 486 || hits[1].Run.ID != "run-base" {
		t.Fatalf("json search: %d %q %q", code, out, errOut)
	}
	code, out, errOut = runCLI(t, "logs", "search", "CALL-1", "--log-db", path, "--result", "failed")
	if code != exitSuccess || len(lines(out)) != 1 || !strings.HasPrefix(out, "run-other\t") || !strings.Contains(out, "run-other-call-1\tfailed\t486") {
		t.Fatalf("text search: %d %q %q", code, out, errOut)
	}
	code, out, _ = runCLI(t, "logs", "search", "200", "--log-db", path, "--limit", "3", "--scenario", "s1")
	if code != exitSuccess || len(lines(out)) != 3 {
		t.Fatalf("limited search: %d %q", code, out)
	}
	if code, _, errOut = runCLI(t, "logs", "search", "x", "--log-db", path); code != exitFailure || !strings.Contains(errOut, "2 characters") {
		t.Fatalf("short query: %d %q", code, errOut)
	}
	if code, _, _ = runCLI(t, "logs", "search", "--log-db", path); code != exitUsage {
		t.Fatalf("missing query: %d", code)
	}
}

func TestLogsCompareReportsChangedCalls(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	seedComparedRuns(t, path)

	code, out, errOut := runCLI(t, "logs", "compare", "run-base", "run-other", "--log-db", path, "--json")
	var cmp app.CallComparison
	if code != exitSuccess || json.Unmarshal([]byte(out), &cmp) != nil || cmp.Total != 2 || cmp.Changed != 1 || len(cmp.Pairs) != 2 || cmp.Pairs[0].Key != "caller|100|200#1" || cmp.Pairs[0].FirstDifference != 1 {
		t.Fatalf("json compare: %d %q %q", code, out, errOut)
	}
	code, out, errOut = runCLI(t, "logs", "compare", "run-base", "run-other", "--log-db", path)
	got := lines(out)
	if code != exitSuccess || len(got) != 3 || !strings.Contains(got[0], "2 calls") || !strings.Contains(got[0], "1 changed") ||
		got[1] != "changed\tcaller|100|200#1\tpassed\tfailed\t1" || got[2] != "same\tcaller|100|200#2\tpassed\tpassed\t-" {
		t.Fatalf("text compare: %d %q %q", code, out, errOut)
	}
	code, out, _ = runCLI(t, "logs", "compare", "run-base", "run-other", "--log-db", path, "--changed")
	if code != exitSuccess || len(lines(out)) != 2 {
		t.Fatalf("changed only: %d %q", code, out)
	}
	if code, _, errOut = runCLI(t, "logs", "compare", "run-base", "missing", "--log-db", path); code != exitFailure || !strings.Contains(errOut, "missing") {
		t.Fatalf("missing run: %d %q", code, errOut)
	}
	if code, _, _ = runCLI(t, "logs", "compare", "run-base", "--log-db", path); code != exitUsage {
		t.Fatalf("one run: %d", code)
	}
}

func TestCLIRunPersistsSeriesOutsideEvents(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "logs.db")
	runner := &fakeRunner{start: func(r *fakeRunner, id string) error {
		r.emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: "pool", TargetCPS: 2}})
		r.emit(appexecution.EventRTPQuality, map[string]any{"instanceId": "caller", "callId": "call", "sipCallId": "sip-1", "rtpQuality": rtpquality.Sample{Received: 50, ExpectedForLoss: 50, JitterMS: new(3.0)}})
		r.emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: "pool", ElapsedMS: 2000, TargetCPS: 2, Started: 4, Final: true}})
		go r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}}
	if code := runScenarioWithRunner(runner, runOptions{scenarioID: "s", logDBPath: logPath, out: &bytes.Buffer{}, errOut: &bytes.Buffer{}}); code != exitSuccess {
		t.Fatalf("exit %d", code)
	}
	s, err := logs.Open(logPath)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	page, err := s.ListRuns(t.Context(), app.RunFilter{})
	if err != nil || len(page.Runs) != 1 {
		t.Fatalf("runs: %+v %v", page, err)
	}
	series, err := s.Series(t.Context(), page.Runs[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(series.Pool) != 2 || !series.Pool[1].Final || len(series.RTP) != 1 || series.RTP[0].Received != 50 || *series.RTP[0].JitterMS != 3 {
		t.Fatalf("series not persisted: %+v", series)
	}
	events, err := s.QueryEvents(t.Context(), page.Runs[0].ID, app.EventFilter{})
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range events.Events {
		if e.Kind != "lifecycle" {
			t.Fatalf("series leaked into events: %+v", e)
		}
	}
}
