package main

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"teleflow/internal/app/scenario/templates"
	executionports "teleflow/internal/core/execution/ports"
)

func TestCheckRejectsExistingOutputBeforeDialing(t *testing.T) {
	dir := t.TempDir()
	name := "builtin-check-call-audio.json"
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte("previous results"), 0o600); err != nil {
		t.Fatal(err)
	}
	var stdout, stderr bytes.Buffer
	cli := newCLI(&stdout, &stderr)
	cli.newRunner = func(executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(_ *fakeRunner, id string) error {
			t.Errorf("started scenario %q despite existing output directory", id)
			return errors.New("unexpected execution")
		}}
	}
	code := cli.execute([]string{"check", "--output-dir", dir})
	if code != 1 || !strings.Contains(stderr.String(), dir) {
		t.Errorf("expected output directory error, got exit %d: %s", code, stderr.String())
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 1 || files[0].Name() != name {
		t.Fatalf("existing output directory changed: %v", files)
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) != "previous results" {
		t.Fatalf("existing report changed: %q, %v", data, err)
	}
}

func TestCheckRequiresOutputDirAndRejectsSavedDatabaseFlag(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "reports")
	for _, args := range [][]string{
		{"check"},
		{"check", "--output-dir", "--timeout", "1s"},
		{"check", "--output-dir", dir, "--db", "scenarios.db"},
	} {
		var stdout, stderr bytes.Buffer
		if code := newCLI(&stdout, &stderr).execute(args); code != 2 {
			t.Errorf("%v returned %d, want usage error: %s", args, code, stderr.String())
		}
	}
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("invalid arguments created output directory or failed to stat it: %v", err)
	}
}

func TestCheckContinuesAfterStartFailure(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "reports")
	var stdout, stderr bytes.Buffer
	cli := newCLI(&stdout, &stderr)
	cli.newRunner = func(executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(_ *fakeRunner, _ string) error {
			return errors.New("loopback unavailable")
		}}
	}
	if code := cli.execute([]string{"check", "--output-dir", dir}); code != 1 {
		t.Errorf("expected aggregate failure, got %d: %s", code, stderr.String())
	}
	for _, id := range []string{"builtin-check-call-audio", "builtin-check-transfer", "builtin-check-direct-call", "builtin-check-ringing"} {
		report := readCheckJSON(t, dir, id)
		if report.Result != "FAIL" || report.Execution != "start_failed" || report.Error != "loopback unavailable" {
			t.Errorf("%s did not report its start failure: %+v", id, report)
		}
	}
	if !strings.Contains(stdout.String(), "0 passed, 9 failed, 0 not run") {
		t.Errorf("summary did not count all failures: %s", stdout.String())
	}
}

func TestCheckInterruptLeavesLaterChecksUnrun(t *testing.T) {
	ctx, interrupt := context.WithCancel(t.Context())
	defer interrupt()
	dir := filepath.Join(t.TempDir(), "reports")
	var stdout, stderr bytes.Buffer
	cli := newCLI(&stdout, &stderr)
	cli.newRunner = func(executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, _ string) error {
			interrupt()
			return r.ctx.Err()
		}}
	}
	cfg := commandConfig{outputDir: dir, timeout: defaultCheckTimeout}
	if code := cli.executeCheck(ctx, cfg); code != 130 {
		t.Errorf("expected interrupted exit, got %d: %s", code, stderr.String())
	}
	report := readCheckJSON(t, dir, "builtin-check-call-audio")
	if report.Execution != "interrupted" || report.Result != "FAIL" {
		t.Errorf("interrupted check has the wrong verdict: %+v", report)
	}
	if _, err := os.Stat(filepath.Join(dir, "builtin-check-dtmf-rtp.json")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("the next check started after interruption or failed to stat its report: %v", err)
	}
}

func TestCheckPairedCallsWithoutAudioFile(t *testing.T) {
	scenarios, err := templates.BuildBuiltInScenarios(filepath.Join(t.TempDir(), "absent.wav"))
	if err != nil {
		t.Fatal(err)
	}
	checks := templates.BuiltInChecks()
	for _, id := range []string{"builtin-check-direct-call", "builtin-check-ringing"} {
		t.Run(id, func(t *testing.T) {
			i := slices.IndexFunc(checks, func(check templates.BuiltInCheck) bool { return check.ScenarioID == id })
			if i < 0 {
				t.Fatalf("missing paired check %q", id)
			}
			dir := t.TempDir()
			test, err := builtInTestOptions(dir, checks[i])
			if err != nil {
				t.Fatal(err)
			}
			var stderr bytes.Buffer
			cli := newCLI(nil, &stderr)
			code := runScenarioWithRunner(cli.newRunner(memoryScenarioRepository(scenarios)), runOptions{
				scenarioID: id, parent: executionports.WithLocalOnly(t.Context()),
				timeout: defaultCheckTimeout, timeoutSet: true, test: test, errOut: &stderr,
			})
			report := readCheckJSON(t, dir, id)
			if code != exitSuccess || report.Execution != "completed" || len(report.CallChecks) != 2 {
				t.Fatalf("expected both call legs to complete, exit %d: %s, report: %+v", code, stderr.String(), report)
			}
			for _, leg := range report.CallChecks {
				if !leg.Passed || leg.Calls != 1 || leg.PassedCalls != 1 {
					t.Errorf("expected one successful SIP dialog per leg: %+v", leg)
				}
			}
		})
	}
}

func TestCheckLoopbackSmoke(t *testing.T) {
	if testing.Short() {
		t.Skip("runs all real loopback scenarios")
	}
	setTestProBuild(t)
	t.Chdir(t.TempDir())
	t.Setenv("TELEFLOW_LICENSE_FILE", filepath.Join(t.TempDir(), "missing.tfl"))
	const dir = "reports"
	var stdout, stderr bytes.Buffer
	cli := newCLI(&stdout, &stderr)
	cli.defaultDBPath = func() (string, error) { return "", errors.New("saved database is unavailable") }
	if code := cli.execute([]string{"check", "--output-dir", dir}); code != 0 {
		t.Fatalf("check returned %d:\n%s\n%s", code, stdout.String(), stderr.String())
	}
	checks := templates.BuiltInChecks()
	for _, check := range checks {
		id := check.ScenarioID
		report := readCheckJSON(t, dir, id)
		if report.ScenarioID != id || report.Result != "PASS" || report.Execution != "completed" || len(report.Checks)+len(report.CallChecks) == 0 {
			t.Errorf("%s did not contain passing execution evidence: %+v", id, report)
		}
		if !strings.Contains(stdout.String(), "PASS "+id+": "+id+".html, "+id+".json, "+id+".xml") {
			t.Errorf("summary did not identify the passing reports for %s: %s", id, stdout.String())
		}
		data, err := os.ReadFile(filepath.Join(dir, id+".xml"))
		if err != nil {
			t.Fatal(err)
		}
		var suite struct {
			XMLName  xml.Name `xml:"testsuite"`
			Tests    int      `xml:"tests,attr"`
			Failures int      `xml:"failures,attr"`
		}
		if err := xml.Unmarshal(data, &suite); err != nil || suite.Tests == 0 || suite.Failures != 0 {
			t.Errorf("%s did not contain passing JUnit results: %+v, %v", id, suite, err)
		}
		html, err := os.ReadFile(filepath.Join(dir, id+".html"))
		if err != nil || !bytes.Contains(html, []byte(id)) {
			t.Errorf("%s is missing its HTML report: %v", id, err)
		}
	}
	files, err := os.ReadDir(dir)
	if err != nil || len(files) != 3*len(checks) {
		t.Fatalf("expected three reports per check and no temporary data: %v, %v", files, err)
	}
}

func readCheckJSON(t *testing.T, dir, id string) runReport {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(dir, id+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var report runReport
	if err := json.Unmarshal(data, &report); err != nil {
		t.Fatal(err)
	}
	return report
}
