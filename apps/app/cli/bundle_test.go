package main

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	appexecution "teleflow/internal/app/execution"
	"teleflow/internal/app/execution/cibundle"
	executionports "teleflow/internal/core/execution/ports"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

func TestBundleRunRejectsOverrides(t *testing.T) {
	for _, override := range [][]string{
		{"scenario-id"},
		{"--db", "scenario.db"},
		{"--log-db", "logs.db"},
		{"--no-log-db"},
		{"--expect-response", "REGISTER=200"},
		{"--expect-call", "TX INVITE -> RX INVITE=200 <= 1500ms"},
		{"--expect-link", `"Caller A" -> "Receiver B" BY TOKEN TO 4002 <= 1500ms`},
		{"--expect-transfer", `"Transferor" VIA "Peer" TO "Target" NUMBER 300`},
		{"--expect-ringgroup", "caller BY TOKEN WINNER desk-a TO 200 WITH desk-b TO 201 <= 500ms"},
		{"--expect-prack", `RX INVITE=183 ON "Caller" <= 1000ms`},
		{"--expect-session", "TX INVITE ON caller REFRESH UPDATE CYCLES 2"},
		{"--gate", "problems<=0"},
		{"--report-json", "custom.json"},
		{"--report-html", "custom.html"},
		{"--junit", "custom.xml"},
		{"--report-calls", "calls.ndjson"},
		{"--bundle", "another.json"},
	} {
		t.Run(override[0], func(t *testing.T) {
			args := append([]string{"run", "--output-dir=results", "--bundle=lab.json"}, override...)
			if _, err := parseCommand(args); err == nil {
				t.Fatalf("accepted conflicting override %v", override)
			}
		})
	}
	if _, err := parseCommand([]string{"run", "--bundle=lab.json"}); err == nil {
		t.Fatal("accepted bundle without --output-dir")
	}
	if _, err := parseCommand([]string{"run", "lab", "--output-dir=results"}); err == nil {
		t.Fatal("accepted --output-dir without --bundle")
	}
}

func TestBundleRunRequiresProBeforeInputAndOutput(t *testing.T) {
	setTestProBuild(t)
	dir := t.TempDir()
	t.Setenv("TELEFLOW_LICENSE_FILE", filepath.Join(dir, "missing.tfl"))
	for _, source := range []string{"--bundle", "--suite"} {
		var stdout, stderr bytes.Buffer
		cli := newBundleTestCLI(t, &stdout, &stderr)
		output := filepath.Join(dir, "results")
		code := cli.execute([]string{"run", source, filepath.Join(dir, "missing.json"), "--output-dir", output})
		if code != exitFailure || !strings.Contains(stderr.String(), "TeleFlow Pro license") {
			t.Fatalf("%s: exit=%d stderr=%q; want license denial before opening the input", source, code, stderr.String())
		}
		assertBundleOutputAbsent(t, output)
	}
}

func TestBundleRunRejectsInvalidInputBeforeOutputOrRunner(t *testing.T) {
	for _, tt := range []struct {
		name, bundle, diagnostic string
	}{
		{"invalid JSON", `{`, "decode bundle"},
		{"invalid schema", `{"version":999}`, "decode bundle"},
		{"directory input", "", "regular file"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			input := dir
			if tt.bundle != "" {
				input = filepath.Join(dir, "bundle.json")
				if err := os.WriteFile(input, []byte(tt.bundle), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			output := filepath.Join(dir, "results")
			var stdout, stderr bytes.Buffer
			cli := newBundleTestCLI(t, &stdout, &stderr)
			code := cli.execute([]string{"run", "--bundle", input, "--output-dir", output})
			if code != exitFailure || !strings.Contains(stderr.String(), tt.diagnostic) {
				t.Fatalf("exit=%d stderr=%q; want %q", code, stderr.String(), tt.diagnostic)
			}
			assertBundleOutputAbsent(t, output)
		})
	}
}

func TestBundleRunAppliesExportedChecksWithoutDatabase(t *testing.T) {
	for _, tt := range []struct {
		name, expectation, gate, verdict string
		checkPassed, gatePassed          bool
		code                             int
	}{
		{"pass", "REGISTER=200", "p95<=25", "PASS", true, true, exitSuccess},
		{"expectation fails", "REGISTER=202", "p95<=25", "FAIL", false, true, exitFailure},
		{"gate fails", "REGISTER=200", "p95<=5", "FAIL", true, false, exitFailure},
	} {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			input := writeBundleFixture(t, dir, tt.expectation, tt.gate, false)
			output := filepath.Join(dir, "results")
			var stdout, stderr bytes.Buffer
			cli := newBundleTestCLI(t, &stdout, &stderr)
			cli.newRunner = func(repo executionports.ScenarioRepository) scenarioRunner {
				return &fakeRunner{start: func(r *fakeRunner, id string) error {
					scenario, err := repo.LoadScenario(r.ctx, id)
					if err != nil || scenario.ID != "ci-lab" {
						t.Fatalf("runner did not load the exported scenario: %#v, %v", scenario, err)
					}
					for _, event := range []struct {
						direction, kind string
						at              int64
						code            int
					}{
						{"sent", "request", 1000, 0},
						{"received", "response", 1020, 200},
					} {
						r.emit(appexecution.EventActionLog, map[string]any{
							"source": "sip", "instanceId": "ua", "timestamp": event.at,
							"sipMessage": map[string]any{
								"direction": event.direction, "messageType": event.kind, "method": "REGISTER",
								"callId": "register-1", "cseq": uint32(1), "branch": "register-branch", "responseCode": event.code,
							},
						})
					}
					r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
					return nil
				}}
			}
			code := cli.execute([]string{"run", "--bundle", input, "--output-dir=" + output, "--timeout", "2s", "--json"})
			if code != tt.code || stderr.Len() != 0 {
				t.Fatalf("exit=%d stderr=%q stdout=%q", code, stderr.String(), stdout.String())
			}
			var result runReport
			if err := json.Unmarshal(readReportFixture(t, filepath.Join(output, "sip-result.json")), &result); err != nil {
				t.Fatal(err)
			}
			if result.Result != tt.verdict || result.ScenarioID != "ci-lab" || result.LogRunID != "" ||
				len(result.Checks) != 1 || result.Checks[0].Passed != tt.checkPassed ||
				len(result.Gates) != 1 || result.Gates[0].Passed != tt.gatePassed {
				t.Fatalf("wrong exported check or gate outcome: %+v", result)
			}
			var suite struct {
				Failures int `xml:"failures,attr"`
			}
			if err := xml.Unmarshal(readReportFixture(t, filepath.Join(output, "sip-result.xml")), &suite); err != nil {
				t.Fatal(err)
			}
			if suite.Failures != tt.code {
				t.Fatalf("wrong JUnit failure count: %d", suite.Failures)
			}
			if html := readReportFixture(t, filepath.Join(output, "sip-result.html")); !bytes.Contains(html, []byte(tt.verdict)) {
				t.Fatal("HTML report is missing the run verdict")
			}
			if !strings.Contains(stdout.String(), `"event":"scenario:verdict"`) {
				t.Fatal("missing verdict on JSON event stream")
			}
			assertBundleDirectory(t, dir, []string{"bundle.json", "results"})
			assertBundleDirectory(t, output, []string{"sip-result.html", "sip-result.json", "sip-result.xml"})
		})
	}
}

func TestBundleRunRejectsUncompilableFlowBeforeOutputOrRunner(t *testing.T) {
	dir := t.TempDir()
	input := writeBundleFixture(t, dir, "REGISTER=200", "", false)
	raw := bytes.Replace(readReportFixture(t, input), []byte(`"1000"`), []byte(`""`), 1)
	if err := os.WriteFile(input, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	output := filepath.Join(dir, "results")
	var stdout, stderr bytes.Buffer
	code := newBundleTestCLI(t, &stdout, &stderr).execute([]string{"run", "--bundle", input, "--output-dir", output})
	if code != exitFailure || !strings.Contains(stderr.String(), "compiler validation") {
		t.Fatalf("exit=%d stderr=%q; want flow compiler failure", code, stderr.String())
	}
	assertBundleOutputAbsent(t, output)
}

func TestBundleRunRejectsExistingOutputWithoutRunner(t *testing.T) {
	dir := t.TempDir()
	input := writeBundleFixture(t, dir, "REGISTER=200", "", false)
	output := filepath.Join(dir, "results")
	if err := os.Mkdir(output, 0o700); err != nil {
		t.Fatal(err)
	}
	prior := filepath.Join(output, "sip-result.json")
	if err := os.WriteFile(prior, []byte("prior report"), 0o600); err != nil {
		t.Fatal(err)
	}
	var stdout, stderr bytes.Buffer
	code := newBundleTestCLI(t, &stdout, &stderr).execute([]string{"run", "--bundle", input, "--output-dir", output})
	if code != exitFailure || !strings.Contains(stderr.String(), "create new output directory") {
		t.Fatalf("exit=%d stderr=%q; want existing output refusal", code, stderr.String())
	}
	if got := string(readReportFixture(t, prior)); got != "prior report" {
		t.Fatalf("overwrote a previous report: %q", got)
	}
	assertBundleDirectory(t, output, []string{"sip-result.json"})
}

func TestBundleRunResolvesRunnerEnvWithoutPublishingCredentials(t *testing.T) {
	dir := t.TempDir()
	input := writeBundleFixture(t, dir, "REGISTER=200", "", true)
	t.Setenv("TELEFLOW_NODE_1_AUTH_USERNAME", "ci-digest-user")
	t.Setenv("TELEFLOW_NODE_1_AUTH_PASSWORD", "")

	var stdout, stderr bytes.Buffer
	cli := newBundleTestCLI(t, &stdout, &stderr)
	output := filepath.Join(dir, "results")
	args := []string{"run", "--bundle", input, "--output-dir", output, "--json"}
	if code := cli.execute(args); code != exitFailure || !strings.Contains(stderr.String(), "TELEFLOW_NODE_1_AUTH_PASSWORD") {
		t.Fatalf("exit=%d stderr=%q; want missing runner secret", code, stderr.String())
	}
	assertBundleOutputAbsent(t, output)

	const secret = "private-digest-value"
	const wireOnly = "private-digest-hash"
	t.Setenv("TELEFLOW_NODE_1_AUTH_PASSWORD", secret)
	stdout.Reset()
	stderr.Reset()
	cli.newRunner = func(repo executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			scenario, err := repo.LoadScenario(r.ctx, id)
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(scenario.FlowData, `"authPassword":"`+secret+`"`) ||
				!strings.Contains(scenario.FlowData, `"authId":"ci-digest-user"`) {
				t.Fatal("runner did not receive the environment credentials")
			}
			r.emit(appexecution.EventActionLog, map[string]any{
				"message": "registration failed for " + secret,
				"sipMessage": map[string]any{
					"raw": "Authorization: Digest response=" + wireOnly,
				},
			})
			return fmt.Errorf("register failed for %s", secret)
		}}
	}
	if code := cli.execute(args); code != exitFailure || !strings.Contains(stderr.String(), "register failed for [redacted]") {
		t.Fatalf("exit=%d stderr=%q; want redacted startup failure", code, stderr.String())
	}
	for _, public := range [][]byte{
		stdout.Bytes(), stderr.Bytes(),
		readReportFixture(t, filepath.Join(output, "sip-result.json")),
		readReportFixture(t, filepath.Join(output, "sip-result.html")),
		readReportFixture(t, filepath.Join(output, "sip-result.xml")),
	} {
		if bytes.Contains(public, []byte(secret)) || bytes.Contains(public, []byte(wireOnly)) {
			t.Fatal("published an environment secret or raw credential-bearing SIP trace")
		}
	}
}

func writeBundleFixture(t *testing.T, dir, expectation, gate string, authenticated bool) string {
	t.Helper()
	var auth string
	if authenticated {
		auth = `,"registerAuth":true,"authId":"original-digest-user","authPassword":"original-digest-password"`
	}
	bundle, err := cibundle.Export(scenariodomain.Scenario{
		ID: "ci-lab", Name: "Bundle registration",
		FlowData: fmt.Sprintf(`{"nodes":[{"id":"ua","type":"sipInstance","data":{"dn":"1000","register":true,"pbxHost":"127.0.0.1","pbxPort":"5060"%s}},{"id":"wait","type":"event","data":{"event":"Timeout","timeout":5}}],"edges":[{"id":"edge","source":"ua","target":"wait"}]}`, auth),
	}, []string{expectation}, gate)
	if err != nil {
		t.Fatal(err)
	}
	var raw bytes.Buffer
	if err := bundle.Write(&raw); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "bundle.json")
	if err := os.WriteFile(path, raw.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func assertBundleDirectory(t *testing.T, dir string, want []string) {
	t.Helper()
	files, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	names := make([]string, 0, len(files))
	for _, file := range files {
		names = append(names, file.Name())
		info, err := file.Info()
		if err != nil {
			t.Fatal(err)
		}
		if runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0 {
			t.Errorf("%s is accessible to other users: %s", file.Name(), info.Mode())
		}
	}
	if !slices.Equal(names, want) {
		t.Fatalf("directory contains %v, want %v", names, want)
	}
}

func newBundleTestCLI(t *testing.T, stdout, stderr *bytes.Buffer) *cli {
	t.Helper()
	cli := newCLI(stdout, stderr)
	cli.defaultDBPath = func() (string, error) {
		t.Fatal("bundle mode resolved the default scenario database")
		return "", errors.New("unexpected database access")
	}
	cli.openRepo = func(string) (scenarioRepository, error) {
		t.Fatal("bundle mode opened a scenario database")
		return nil, errors.New("unexpected database access")
	}
	cli.newRunner = func(executionports.ScenarioRepository) scenarioRunner {
		t.Fatal("rejected bundle initialized a scenario runner")
		return nil
	}
	return cli
}

func assertBundleOutputAbsent(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("output created for rejected bundle: %v", err)
	}
}
