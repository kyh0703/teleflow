package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	logs "teleflow/internal/adapters/sqlite/runlog"
	appexecution "teleflow/internal/app/execution"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testhistory"
	app "teleflow/internal/app/runlog"
)

const loggedActions = 2100

func seedLogs(t *testing.T, path string) {
	t.Helper()
	s, err := logs.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	failed := app.Run{ID: "run-failed", Kind: "cli", ScenarioID: "s1", ScenarioName: "Busy call", StartedAt: now, Outcome: "running"}
	s.Start(failed)
	seq := int64(0)
	sip := func(callID, method string, code int, reason string) {
		seq++
		m := map[string]any{"direction": "received", "method": method, "callId": callID, "from": "100", "to": "200"}
		if code > 0 {
			m["responseCode"], m["reasonPhrase"] = code, reason
		}
		s.Append(app.Entry{RunID: failed.ID, SIPCallID: callID, Raw: method, Event: app.Event{Sequence: seq, Timestamp: now + seq, Kind: "sip", Level: "info", Source: "action", Message: method, SIPMessage: m}})
	}
	sip("call-busy", "INVITE", 0, "")
	sip("call-busy", "INVITE", 486, "Busy Here")
	sip("call-ok", "INVITE", 0, "")
	sip("call-ok", "INVITE", 200, "OK")
	for range loggedActions {
		seq++
		s.Append(app.Entry{RunID: failed.ID, Event: app.Event{Sequence: seq, Timestamp: now + seq, Kind: "action", Level: "info", Source: "action", Message: "step"}})
	}
	seq++
	s.Append(app.Entry{RunID: failed.ID, Event: app.Event{Sequence: seq, Timestamp: now + seq, Kind: "action", Level: "error", Source: "action", Message: "peer said\nbusy"}})
	failed.Outcome, failed.FinishedAt = "failed", now+seq
	s.Finish(failed, testhistory.Verdict{Passed: false, CallChecks: []sipcheck.CallCheck{}})
	passed := app.Run{ID: "run-passed", Kind: "cli", ScenarioID: "s2", ScenarioName: "Answer", StartedAt: now - 1000, Outcome: "running"}
	s.Start(passed)
	passed.Outcome = "completed"
	s.Finish(passed, nil)
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
}

func runCLI(t *testing.T, args ...string) (int, string, string) {
	t.Helper()
	var out, errOut bytes.Buffer
	code := newCLI(&out, &errOut).execute(args)
	return code, out.String(), errOut.String()
}

func lines(text string) []string {
	return strings.Split(strings.TrimSuffix(text, "\n"), "\n")
}

func TestLogsListFiltersRunsFromDefaultLogDatabase(t *testing.T) {
	dir := t.TempDir()
	seedLogs(t, filepath.Join(dir, "logs.db"))
	db := filepath.Join(dir, "scenarios.db")

	code, out, errOut := runCLI(t, "logs", "list", "--db", db, "--json")
	var runs []app.Run
	if code != exitSuccess || json.Unmarshal([]byte(out), &runs) != nil || len(runs) != 2 || runs[0].ID != "run-failed" {
		t.Fatalf("json list: %d %q %q", code, out, errOut)
	}
	code, out, errOut = runCLI(t, "logs", "list", "--log-db", filepath.Join(dir, "logs.db"), "--scenario", "s2")
	if code != exitSuccess || len(lines(out)) != 1 || !strings.HasPrefix(out, "run-passed\t") || !strings.Contains(out, "completed") {
		t.Fatalf("scenario filter: %d %q %q", code, out, errOut)
	}
	code, out, _ = runCLI(t, "logs", "list", "--db", db, "--outcome", "failed", "--limit", "1")
	if code != exitSuccess || len(lines(out)) != 1 || !strings.HasPrefix(out, "run-failed\t") {
		t.Fatalf("outcome filter: %d %q", code, out)
	}
}

func TestLogsShowPagesThroughEveryEvent(t *testing.T) {
	dir := t.TempDir()
	seedLogs(t, filepath.Join(dir, "logs.db"))
	db := filepath.Join(dir, "scenarios.db")

	code, out, errOut := runCLI(t, "logs", "show", "run-failed", "--db", db, "--json")
	var events []app.Event
	if code != exitSuccess || json.Unmarshal([]byte(out), &events) != nil || len(events) != loggedActions+5 {
		t.Fatalf("json show: %d events=%d %q", code, len(events), errOut)
	}
	code, out, _ = runCLI(t, "logs", "show", "run-failed", "--db", db)
	if code != exitSuccess || len(lines(out)) != loggedActions+5 {
		t.Fatalf("text show must print one line per event: %d lines=%d", code, len(lines(out)))
	}
	code, out, _ = runCLI(t, "logs", "show", "run-failed", "--db", db, "--call", "call-busy")
	if code != exitSuccess || len(lines(out)) != 2 || !strings.Contains(out, "INVITE") {
		t.Fatalf("call filter: %d %q", code, out)
	}
	code, out, _ = runCLI(t, "logs", "show", "run-failed", "--db", db, "--level", "error")
	if code != exitSuccess || len(lines(out)) != 1 || !strings.Contains(out, `peer said\nbusy`) {
		t.Fatalf("level filter: %d %q", code, out)
	}
	if code, _, errOut = runCLI(t, "logs", "show", "missing", "--db", db); code != exitFailure || !strings.Contains(errOut, "missing") {
		t.Fatalf("missing run: %d %q", code, errOut)
	}
}

func TestLogsCallsFiltersByResult(t *testing.T) {
	dir := t.TempDir()
	seedLogs(t, filepath.Join(dir, "logs.db"))
	db := filepath.Join(dir, "scenarios.db")

	code, out, errOut := runCLI(t, "logs", "calls", "run-failed", "--db", db, "--result", "failed", "--json")
	var calls []app.Call
	if code != exitSuccess || json.Unmarshal([]byte(out), &calls) != nil || len(calls) != 1 || calls[0].SIPCallID != "call-busy" || calls[0].Reason != "SIP 486 Busy Here" {
		t.Fatalf("json calls: %d %q %q", code, out, errOut)
	}
	code, out, _ = runCLI(t, "logs", "calls", "run-failed", "--db", db)
	if code != exitSuccess || len(lines(out)) != 2 || !strings.HasPrefix(out, "call-busy\tfailed\t486") {
		t.Fatalf("text calls: %d %q", code, out)
	}
	if code, _, _ = runCLI(t, "logs", "calls", "run-failed", "--db", db, "--result", "bogus"); code != exitUsage {
		t.Fatalf("bogus result: %d", code)
	}
}

func TestLogsExportWritesZip(t *testing.T) {
	dir := t.TempDir()
	seedLogs(t, filepath.Join(dir, "logs.db"))
	db := filepath.Join(dir, "scenarios.db")
	target := filepath.Join(dir, "run.zip")

	if code, _, errOut := runCLI(t, "logs", "export", "run-failed", "--db", db, "-o", target); code != exitSuccess {
		t.Fatalf("export: %d %q", code, errOut)
	}
	zr, err := zip.OpenReader(target)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	names := map[string]bool{}
	for _, f := range zr.File {
		names[f.Name] = true
	}
	for _, name := range []string{"run.json", "events.ndjson", "calls.csv", "sip.txt"} {
		if !names[name] {
			t.Fatalf("missing %s in %v", name, names)
		}
	}
	if code, _, _ := runCLI(t, "logs", "export", "missing", "--db", db, "-o", filepath.Join(dir, "missing.zip")); code != exitFailure {
		t.Fatalf("missing run exported: %d", code)
	}
	if _, err := os.Stat(filepath.Join(dir, "missing.zip")); !os.IsNotExist(err) {
		t.Fatalf("failed export left a file: %v", err)
	}
	if code, _, _ := runCLI(t, "logs", "export", "run-failed", "--db", db); code != exitUsage {
		t.Fatalf("export without -o: %d", code)
	}
}

func TestLogsRequireExistingDatabase(t *testing.T) {
	dir := t.TempDir()
	code, _, errOut := runCLI(t, "logs", "list", "--db", filepath.Join(dir, "scenarios.db"))
	if code != exitFailure || !strings.Contains(errOut, "logs.db") {
		t.Fatalf("missing database: %d %q", code, errOut)
	}
	if _, err := os.Stat(filepath.Join(dir, "logs.db")); !os.IsNotExist(err) {
		t.Fatalf("logs command created a database: %v", err)
	}
	if code, _, _ := runCLI(t, "logs"); code != exitUsage {
		t.Fatalf("missing subcommand: %d", code)
	}
}

func TestRunReportIncludesLogRunID(t *testing.T) {
	dir := t.TempDir()
	logPath := filepath.Join(dir, "logs.db")
	jsonPath, htmlPath := filepath.Join(dir, "report.json"), filepath.Join(dir, "report.html")
	runner := &fakeRunner{start: func(r *fakeRunner, id string) error {
		go r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}}
	code := runScenarioWithRunner(runner, runOptions{scenarioID: "s", logDBPath: logPath, test: testOptions{jsonPath: jsonPath, htmlPath: htmlPath}, out: &bytes.Buffer{}, errOut: &bytes.Buffer{}})
	if code != exitSuccess {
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
	var report struct {
		LogRunID string `json:"logRunId"`
	}
	if err := json.Unmarshal(readReportFixture(t, jsonPath), &report); err != nil || report.LogRunID != page.Runs[0].ID {
		t.Fatalf("report logRunId %q, stored %q: %v", report.LogRunID, page.Runs[0].ID, err)
	}
	if !strings.Contains(string(readReportFixture(t, htmlPath)), page.Runs[0].ID) {
		t.Fatal("HTML report misses the log run ID")
	}
}
