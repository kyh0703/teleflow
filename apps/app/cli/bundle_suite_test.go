package main

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	appexecution "teleflow/internal/app/execution"
	executionports "teleflow/internal/core/execution/ports"
)

func TestBundleSuiteRejectsInvalidManifestBeforeOutput(t *testing.T) {
	for _, tt := range []struct {
		name string
		body string
	}{
		{"duplicate IDs", `{"version":1,"cases":[{"id":"normal","bundle":"one.json"},{"id":"normal","bundle":"two.json"}]}`},
		{"unsafe ID", `{"version":1,"cases":[{"id":"../normal","bundle":"one.json"}]}`},
		{"absolute path", `{"version":1,"cases":[{"id":"normal","bundle":"/one.json"}]}`},
		{"traversal", `{"version":1,"cases":[{"id":"normal","bundle":"sub/../one.json"}]}`},
		{"windows path", `{"version":1,"cases":[{"id":"normal","bundle":"C:\\one.json"}]}`},
		{"unknown root field", `{"version":1,"cases":[{"id":"normal","bundle":"one.json"}],"timeout":"1s"}`},
		{"unknown case field", `{"version":1,"cases":[{"id":"normal","bundle":"one.json","timeout":"1s"}]}`},
		{"duplicate root key", `{"version":1,"version":1,"cases":[{"id":"normal","bundle":"one.json"}]}`},
		{"duplicate case key", `{"version":1,"cases":[{"id":"normal","bundle":"one.json","\u0062undle":"two.json"}]}`},
		{"trailing value", `{"version":1,"cases":[{"id":"normal","bundle":"one.json"}]} {}`},
		{"unknown version", `{"version":2,"cases":[{"id":"normal","bundle":"one.json"}]}`},
		{"empty cases", `{"version":1,"cases":[]}`},
		{"none enabled", `{"version":1,"cases":[{"id":"off","bundle":"missing.json","enabled":false}]}`},
		{"null enabled", `{"version":1,"cases":[{"id":"normal","bundle":"one.json","enabled":null}]}`},
		{"string enabled", `{"version":1,"cases":[{"id":"normal","bundle":"one.json","enabled":"true"}]}`},
		{"number enabled", `{"version":1,"cases":[{"id":"normal","bundle":"one.json","enabled":1}]}`},
		{"duplicate enabled", `{"version":1,"cases":[{"id":"normal","bundle":"one.json","enabled":false,"enabled":true}]}`},
		{"disabled traversal", `{"version":1,"cases":[{"id":"off","bundle":"../other.json","enabled":false},{"id":"normal","bundle":"one.json"}]}`},
		{"oversized", `{"version":1,"cases":[{"id":"normal","bundle":"one.json"}]}` + strings.Repeat(" ", 4<<20)},
	} {
		t.Run(tt.name, func(t *testing.T) {
			cfg := writeBundleSuiteFixture(t, t.TempDir(), tt.body)
			var stdout, stderr bytes.Buffer
			if code := newBundleTestCLI(t, &stdout, &stderr).executeBundleSuite(t.Context(), cfg); code != exitFailure {
				t.Fatalf("exit=%d, want rejected manifest: %s", code, &stderr)
			}
			assertBundleOutputAbsent(t, cfg.outputDir)
		})
	}
}

func TestBundleSuiteRejectsOverLimitBeforeAnyCalls(t *testing.T) {
	var cases []string
	for i := range 51 {
		cases = append(cases, fmt.Sprintf(`{"id":"call-%d","bundle":"bundle.json"}`, i))
	}
	cfg := writeBundleSuiteFixture(t, t.TempDir(), `{"version":1,"cases":[`+strings.Join(cases, ",")+`]}`)
	var stdout, stderr bytes.Buffer
	if code := newBundleTestCLI(t, &stdout, &stderr).executeBundleSuite(t.Context(), cfg); code != exitFailure {
		t.Fatalf("oversized suite returned exit=%d", code)
	}
	assertBundleOutputAbsent(t, cfg.outputDir)
}

func TestBundleSuiteRejectsBundleSymlinkOutsideManifestDirectory(t *testing.T) {
	dir := t.TempDir()
	writeBundleFixture(t, dir, "REGISTER=200", "", false)
	suiteDir := filepath.Join(dir, "suite")
	if err := os.Mkdir(suiteDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("..", filepath.Join(suiteDir, "linked")); err != nil {
		if runtime.GOOS == "windows" {
			t.Skipf("symlinks not supported: %v", err)
		}
		t.Fatal(err)
	}
	for _, bundle := range []string{"linked/bundle.json", "linked/missing.json"} {
		cfg := writeBundleSuiteFixture(t, suiteDir, `{"version":1,"cases":[{"id":"normal","bundle":"`+bundle+`"}]}`)
		var stdout, stderr bytes.Buffer
		if code := newBundleTestCLI(t, &stdout, &stderr).executeBundleSuite(t.Context(), cfg); code != exitFailure {
			t.Fatalf("exit=%d, want 1 for escaping symlink: %s", code, &stderr)
		}
		assertBundleOutputAbsent(t, cfg.outputDir)
	}
}

func TestBundleSuiteSkipsDisabledCasesWithoutAccessingBundles(t *testing.T) {
	dir := t.TempDir()
	writeBundleFixture(t, dir, "REGISTER=200", "", false)
	if err := os.Symlink("..", filepath.Join(dir, "outside")); err != nil && runtime.GOOS != "windows" {
		t.Fatal(err)
	}
	cfg := writeBundleSuiteFixture(t, dir, `{"version":1,"cases":[
		{"id":"off","bundle":"missing.json","enabled":false},
		{"id":"active","bundle":"bundle.json","enabled":true},
		{"id":"unused","bundle":"outside/other.json","enabled":false},
		{"id":"default","bundle":"bundle.json"}
	]}`)
	var stdout, stderr bytes.Buffer
	cli := newBundleTestCLI(t, &stdout, &stderr)
	cli.newRunner = func(executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			r.emit(appexecution.EventActionLog, callSIPFixture("reg", "received", "REGISTER", "branch", "registrar", "", 1, 200))
			r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}}
	}
	if code := cli.executeBundleSuite(t.Context(), cfg); code != exitSuccess {
		t.Fatalf("exit=%d for valid enabled cases: %s", code, &stderr)
	}
	report, junit := readBundleSuiteTestReports(t, cfg.outputDir)
	if report.Result != "PASS" || len(report.Cases) != 4 || len(junit.Cases) != 4 || junit.Tests != 4 || junit.Skipped != 2 || junit.Failures != 0 {
		t.Fatalf("wrong aggregate: JSON=%+v JUnit=%+v", report, junit)
	}
	for i, id := range []string{"off", "active", "unused", "default"} {
		row, test := report.Cases[i], junit.Cases[i]
		if row.ID != id || test.Name != id {
			t.Fatalf("case %d out of order: %+v %+v", i, row, test)
		}
		if id == "off" || id == "unused" {
			if row.Result != "SKIPPED" || row.ExitCode != nil || row.JSONPath != "" || row.HTMLPath != "" || row.JUnitPath != "" || !strings.Contains(row.Reason, "disabled") || test.Skipped == nil {
				t.Fatalf("wrong disabled result: %+v %+v", row, test)
			}
		} else if row.Result != "PASS" || row.ExitCode == nil || *row.ExitCode != 0 || test.Skipped != nil {
			t.Fatalf("wrong enabled result: %+v %+v", row, test)
		}
	}
	assertBundleDirectory(t, cfg.outputDir, []string{"active", "default", "suite-result.json", "suite-result.xml"})
}

func TestBundleSuiteKeepsSetupFailuresAndCallDetailsInCaseOrder(t *testing.T) {
	dir := t.TempDir()
	bundles := filepath.Join(dir, "bundles")
	if err := os.Mkdir(bundles, 0o700); err != nil {
		t.Fatal(err)
	}
	writeBundleFixture(t, bundles, "CALL TX INVITE -> RX INVITE=200 -> TX ACK", "", true)
	if err := os.WriteFile(filepath.Join(bundles, "malformed.json"), []byte(`{"credential":"invalid-bundle-private-value"`), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := writeBundleSuiteFixture(t, dir, `{"version":1,"cases":[
		{"id":"missing-file","bundle":"bundles/missing.json"},
		{"id":"broken","bundle":"bundles/malformed.json"},
		{"id":"missing-secret","bundle":"bundles/bundle.json"},
		{"id":"call-failure","bundle":"bundles/bundle.json"},
		{"id":"normal","bundle":"bundles/bundle.json"}
	]}`)
	const privateUser, privatePassword = "scoped-digest-user", "scoped-digest-password"
	t.Setenv("TELEFLOW_CASE_MISSING_SECRET_NODE_1_AUTH_USERNAME", "missing-secret-digest-user")
	t.Setenv("TELEFLOW_CASE_MISSING_SECRET_NODE_1_AUTH_PASSWORD", "")
	t.Setenv("TELEFLOW_NODE_1_AUTH_PASSWORD", "unscoped-value-must-not-be-used")
	t.Setenv("TELEFLOW_CASE_CALL_FAILURE_NODE_1_AUTH_USERNAME", privateUser)
	t.Setenv("TELEFLOW_CASE_CALL_FAILURE_NODE_1_AUTH_PASSWORD", privatePassword)
	t.Setenv("TELEFLOW_CASE_NORMAL_NODE_1_AUTH_USERNAME", "normal-digest-user")
	t.Setenv("TELEFLOW_CASE_NORMAL_NODE_1_AUTH_PASSWORD", "normal-digest-password")

	var stdout, stderr bytes.Buffer
	cli := newBundleTestCLI(t, &stdout, &stderr)
	cli.newRunner = func(repo executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			scenario, err := repo.LoadScenario(r.ctx, id)
			if err != nil {
				return err
			}
			isNormal := strings.Contains(scenario.FlowData, `"authPassword":"normal-digest-password"`)
			if !isNormal && !strings.Contains(scenario.FlowData, `"authPassword":"`+privatePassword+`"`) {
				return errors.New("runner did not receive its case-scoped authentication input")
			}
			const callID = "regression-call"
			invite := callSIPFixture(callID, "sent", "INVITE", "invite-branch", "caller", "", 1, 0)
			if !isNormal {
				invite["sipMessage"].(map[string]any)["from"] = privateUser
			}
			r.emit(appexecution.EventActionLog, invite)
			r.emit(appexecution.EventActionLog, callSIPFixture(callID, "received", "INVITE", "invite-branch", "caller", "callee", 1, 200))
			if isNormal {
				r.emit(appexecution.EventActionLog, callSIPFixture(callID, "sent", "ACK", "ack-branch", "caller", "callee", 1, 0))
			} else {
				r.emit(appexecution.EventFailed, map[string]any{"error": "failed as " + privateUser + " using " + privatePassword})
				return nil
			}
			r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}}
	}
	if code := cli.executeBundleSuite(t.Context(), cfg); code != exitFailure {
		t.Fatalf("exit=%d, want 1: stderr=%s", code, &stderr)
	}
	report, junit := readBundleSuiteTestReports(t, cfg.outputDir)
	if report.Result != "FAIL" || junit.Tests != 5 || junit.Failures != 4 || len(report.Cases) != 5 || len(junit.Cases) != 5 {
		t.Fatalf("wrong suite verdict or counts: JSON=%+v JUnit=%+v", report, junit)
	}
	for i, want := range []struct {
		id, result, reason string
		code               int
		artifacts          bool
	}{
		{"missing-file", "FAIL", "bundle", 1, false},
		{"broken", "FAIL", "bundle", 1, false},
		{"missing-secret", "FAIL", "TELEFLOW_CASE_MISSING_SECRET_NODE_1_AUTH_PASSWORD", 1, false},
		{"call-failure", "FAIL", "", 1, true},
		{"normal", "PASS", "", 0, true},
	} {
		row, test := report.Cases[i], junit.Cases[i]
		if row.ID != want.id || row.Result != want.result || row.ExitCode == nil || *row.ExitCode != want.code || !strings.Contains(row.Reason, want.reason) || test.Name != want.id || (test.Failure != nil) != (want.code != 0) {
			t.Fatalf("wrong result for %s: JSON=%+v JUnit=%+v", want.id, row, test)
		}
		if !want.artifacts {
			if row.JSONPath != "" || row.HTMLPath != "" || row.JUnitPath != "" {
				t.Fatalf("case %s points to reports it did not produce: %+v", want.id, row)
			}
			continue
		}
		if row.JSONPath != want.id+"/sip-result.json" || row.HTMLPath != want.id+"/sip-result.html" || row.JUnitPath != want.id+"/sip-result.xml" {
			t.Fatalf("wrong relative artifact paths for %s: %+v", want.id, row)
		}
		assertBundleDirectory(t, filepath.Join(cfg.outputDir, want.id), []string{"sip-result.html", "sip-result.json", "sip-result.xml"})
	}
	for format, details := range map[string]string{"JSON": report.Cases[3].Reason, "JUnit": junit.Cases[3].Failure.Details} {
		if !strings.Contains(details, `Call-ID "regression-call"`) || !strings.Contains(details, "TX ACK") || !strings.Contains(details, "failed as [redacted] using [redacted]") {
			t.Fatalf("aggregate %s lost original failure evidence: %s", format, details)
		}
	}
	assertBundleDirectory(t, cfg.outputDir, []string{"call-failure", "normal", "suite-result.json", "suite-result.xml"})
	for _, artifact := range []string{"suite-result.json", "suite-result.xml", "call-failure/sip-result.json", "call-failure/sip-result.html", "call-failure/sip-result.xml"} {
		body := readReportFixture(t, filepath.Join(cfg.outputDir, filepath.FromSlash(artifact)))
		for _, secret := range []string{privateUser, privatePassword, "artifact-secret", "invalid-bundle-private-value"} {
			if bytes.Contains(body, []byte(secret)) {
				t.Fatalf("%s leaked private data", artifact)
			}
		}
	}
}

func TestBundleSuiteAbortsOnCancellation(t *testing.T) {
	dir := t.TempDir()
	writeBundleFixture(t, dir, "REGISTER=200", "", false)
	cfg := writeBundleSuiteFixture(t, dir, `{"version":1,"cases":[{"id":"active","bundle":"bundle.json"},{"id":"later","bundle":"bundle.json"}]}`)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var stdout, stderr bytes.Buffer
	cli := newBundleTestCLI(t, &stdout, &stderr)
	cli.newRunner = func(executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(*fakeRunner, string) error {
			cancel()
			return nil
		}}
	}
	if code := cli.executeBundleSuite(ctx, cfg); code != exitInterrupted {
		t.Fatalf("exit=%d, want 130: %s", code, &stderr)
	}
	report, junit := readBundleSuiteTestReports(t, cfg.outputDir)
	if report.Result != "FAIL" || len(report.Cases) != 2 || junit.Failures != 1 || junit.Skipped != 1 || len(junit.Cases) != 2 {
		t.Fatalf("wrong interrupted suite: JSON=%+v JUnit=%+v", report, junit)
	}
	active, later := report.Cases[0], report.Cases[1]
	if active.Result != "FAIL" || active.ExitCode == nil || *active.ExitCode != 130 || active.JUnitPath != "active/sip-result.xml" || junit.Cases[0].Failure == nil {
		t.Fatalf("wrong active result: %+v", active)
	}
	if later.Result != "SKIPPED" || later.ExitCode != nil || later.Reason == "" || junit.Cases[1].Skipped == nil || junit.Cases[1].Failure != nil {
		t.Fatalf("wrong skipped result: %+v", later)
	}
	assertBundleDirectory(t, cfg.outputDir, []string{"active", "suite-result.json", "suite-result.xml"})
}

func TestBundleSuiteContinuesAfterCaseTimeout(t *testing.T) {
	dir := t.TempDir()
	writeBundleFixture(t, dir, "REGISTER=200", "", false)
	cfg := writeBundleSuiteFixture(t, dir, `{"version":1,"cases":[{"id":"slow","bundle":"bundle.json"},{"id":"next","bundle":"bundle.json"}]}`)
	cfg.timeout = 100 * time.Millisecond
	var stdout, stderr bytes.Buffer
	cli := newBundleTestCLI(t, &stdout, &stderr)
	first := true
	cli.newRunner = func(executionports.ScenarioRepository) scenarioRunner {
		if first {
			first = false
			return &fakeRunner{}
		}
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			r.emit(appexecution.EventActionLog, callSIPFixture("register-1", "received", "REGISTER", "register-branch", "registrar", "", 1, 200))
			r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}}
	}
	if code := cli.executeBundleSuite(t.Context(), cfg); code != exitFailure {
		t.Fatalf("suite exit=%d, want 1 despite per-case exit 124: %s", code, &stderr)
	}
	report, junit := readBundleSuiteTestReports(t, cfg.outputDir)
	if report.Result != "FAIL" || len(report.Cases) != 2 || junit.Failures != 1 || len(junit.Cases) != 2 {
		t.Fatalf("wrong timeout aggregate: JSON=%+v JUnit=%+v", report, junit)
	}
	slow, next := report.Cases[0], report.Cases[1]
	if slow.Result != "FAIL" || slow.ExitCode == nil || *slow.ExitCode != 124 || slow.JUnitPath == "" || junit.Cases[0].Failure == nil || !strings.Contains(junit.Cases[0].Failure.Details, "timed out") {
		t.Fatalf("wrong timeout result: JSON=%+v JUnit=%+v", slow, junit.Cases[0])
	}
	if next.Result != "PASS" || next.ExitCode == nil || *next.ExitCode != 0 || next.JUnitPath == "" || junit.Cases[1].Failure != nil {
		t.Fatalf("case after timeout did not pass: JSON=%+v JUnit=%+v", next, junit.Cases[1])
	}
	if !strings.Contains(stdout.String(), "FAIL slow") || !strings.Contains(stdout.String(), "PASS next") {
		t.Fatalf("console results do not identify the timed out and succeeding cases: %s", &stdout)
	}
}

func writeBundleSuiteFixture(t *testing.T, dir, manifest string) commandConfig {
	t.Helper()
	cfg := commandConfig{suitePath: filepath.Join(dir, "suite.json"), outputDir: filepath.Join(dir, "results"), timeout: 2 * time.Second}
	if err := os.WriteFile(cfg.suitePath, []byte(manifest), 0o600); err != nil {
		t.Fatal(err)
	}
	return cfg
}

type bundleSuiteTestCase struct {
	ID        string `json:"id"`
	Result    string `json:"result"`
	ExitCode  *int   `json:"exitCode"`
	Reason    string `json:"reason"`
	JSONPath  string `json:"jsonPath"`
	HTMLPath  string `json:"htmlPath"`
	JUnitPath string `json:"junitPath"`
}

type bundleSuiteTestReport struct {
	Result string                `json:"result"`
	Cases  []bundleSuiteTestCase `json:"cases"`
}

type bundleSuiteTestJUnit struct {
	Tests    int `xml:"tests,attr"`
	Failures int `xml:"failures,attr"`
	Skipped  int `xml:"skipped,attr"`
	Cases    []struct {
		Name    string `xml:"name,attr"`
		Failure *struct {
			Details string `xml:",chardata"`
		} `xml:"failure"`
		Skipped *struct{} `xml:"skipped"`
	} `xml:"testcase"`
}

func readBundleSuiteTestReports(t *testing.T, dir string) (bundleSuiteTestReport, bundleSuiteTestJUnit) {
	t.Helper()
	var report bundleSuiteTestReport
	if err := json.Unmarshal(readReportFixture(t, filepath.Join(dir, "suite-result.json")), &report); err != nil {
		t.Fatal(err)
	}
	var junit bundleSuiteTestJUnit
	if err := xml.Unmarshal(readReportFixture(t, filepath.Join(dir, "suite-result.xml")), &junit); err != nil {
		t.Fatal(err)
	}
	return report, junit
}
