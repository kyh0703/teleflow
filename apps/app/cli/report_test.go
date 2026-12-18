package main

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	appexecution "teleflow/internal/app/execution"
	executionports "teleflow/internal/core/execution/ports"
)

func TestRunSIPRegressionReports(t *testing.T) {
	pbx, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		var buf [4096]byte
		for {
			n, peer, err := pbx.ReadFromUDP(buf[:])
			if err != nil {
				return
			}
			msg, err := sip.ParseMessage(buf[:n])
			req, ok := msg.(*sip.Request)
			if err != nil || !ok || req.Method != sip.REGISTER {
				continue
			}
			res := sip.NewResponseFromRequest(req, 200, "OK", nil)
			if _, err := pbx.WriteToUDP([]byte(res.String()), peer); err != nil {
				return
			}
		}
	}()
	t.Cleanup(func() {
		pbx.Close()
		<-done
	})

	db := filepath.Join(t.TempDir(), "scenarios.db")
	repo, err := scenariosqlite.NewRepository(db)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { repo.Close() })
	scenario, err := repo.CreateScenario(t.Context(), "default", "Loopback registration")
	if err != nil {
		t.Fatal(err)
	}
	flow := fmt.Sprintf(`{"nodes":[{"id":"ua","type":"sipInstance","data":{"dn":"1000","register":true,"pbxHost":"127.0.0.1","pbxPort":"%d"}},{"id":"wait","type":"event","data":{"event":"Timeout","timeout":5}}],"edges":[{"id":"edge","source":"ua","target":"wait"}]}`, pbx.LocalAddr().(*net.UDPAddr).Port)
	if err := repo.SaveScenario(context.Background(), scenario.ID, flow); err != nil {
		t.Fatal(err)
	}

	for _, tt := range []struct {
		name, expectation, verdict string
		code, failures             int
	}{
		{"matching response", "REGISTER=200", "PASS", 0, 0},
		{"different response", "REGISTER=202", "FAIL", 1, 1},
	} {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			jsonPath, xmlPath := filepath.Join(dir, "sip.json"), filepath.Join(dir, "sip.xml")
			htmlPath := filepath.Join(dir, "sip.html")
			var out, stderr bytes.Buffer
			code := newCLI(&out, &stderr).execute([]string{"run", scenario.ID, "--db", db, "--timeout", "2s", "--expect-response=" + tt.expectation, "--gate", "p95<=2000", "--report-json", jsonPath, "--junit", xmlPath, "--report-html", htmlPath})
			if code != tt.code || !strings.Contains(out.String(), tt.verdict) {
				t.Fatalf("exit=%d stdout=%q stderr=%q", code, out.String(), stderr.String())
			}
			var result struct {
				Result  string `json:"result"`
				Metrics struct {
					ResponseSamples int `json:"responseSamples"`
				} `json:"metrics"`
				Gates []struct {
					Passed bool `json:"passed"`
				} `json:"gates"`
				Checks []struct {
					ObservedCodes []int `json:"observedCodes"`
					Passed        bool  `json:"passed"`
				} `json:"checks"`
			}
			if err := json.Unmarshal(readReportFixture(t, jsonPath), &result); err != nil {
				t.Fatal(err)
			}
			if result.Result != tt.verdict || len(result.Checks) != 1 || result.Checks[0].Passed != (tt.code == 0) || fmt.Sprint(result.Checks[0].ObservedCodes) != "[200]" {
				t.Fatalf("incorrect JSON verdict: %+v", result)
			}
			if result.Metrics.ResponseSamples < 1 || len(result.Gates) != 1 || !result.Gates[0].Passed {
				t.Fatalf("the gate did not measure the real REGISTER round trip: %+v", result)
			}
			var suite struct {
				Tests    int `xml:"tests,attr"`
				Failures int `xml:"failures,attr"`
				Cases    []struct {
					Name      string `xml:"name,attr"`
					SystemOut string `xml:"system-out"`
					Failure   *struct {
						Message string `xml:"message,attr"`
					} `xml:"failure"`
				} `xml:"testcase"`
			}
			if err := xml.Unmarshal(readReportFixture(t, xmlPath), &suite); err != nil {
				t.Fatal(err)
			}
			responseCase := "Received " + strings.Replace(tt.expectation, "=", " ", 1)
			wantFailures := map[string]bool{
				"Scenario completed": false,
				responseCase:         tt.failures != 0,
				"Gate p95<=2000":     false,
				"SIP/SDP checks":     false,
			}
			if suite.Tests != len(suite.Cases) || suite.Tests != len(wantFailures) || suite.Failures != tt.failures {
				t.Fatalf("incorrect JUnit totals: %+v", suite)
			}
			for _, c := range suite.Cases {
				wantFailure, ok := wantFailures[c.Name]
				if !ok || (c.Failure != nil) != wantFailure {
					t.Fatalf("unexpected JUnit case: %+v", c)
				}
				delete(wantFailures, c.Name)
				if c.Name == responseCase && wantFailure && !strings.Contains(c.Failure.Message, "200") {
					t.Fatalf("JUnit did not explain the observed REGISTER 200: %+v", c.Failure)
				}
				if c.Name == "SIP/SDP checks" && !strings.Contains(c.SystemOut, "SIP/SDP checks:") {
					t.Fatalf("JUnit protocol case lacks its informational summary: %+v", c)
				}
			}
			html := string(readReportFixture(t, htmlPath))
			if !strings.Contains(html, `href="#sip-REGISTER"`) || !strings.Contains(html, `id="sip-REGISTER"`) || !strings.Contains(html, `200 OK`) {
				t.Fatalf("HTML is missing the linked observed REGISTER response: %q", html)
			}
		})
	}
}

func TestResponseExpectationsIgnoreSentAndSummaryEvents(t *testing.T) {
	db := filepath.Join(t.TempDir(), "scenarios.db")
	var out, stderr bytes.Buffer
	command := newCLI(&out, &stderr)
	command.newRunner = func(_ executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			for _, row := range []struct {
				source, direction, method string
				code                      int
			}{
				{"sip", "sent", "INVITE", 200},
				{"action", "received", "INVITE", 200},
				{"sip", "received", "BYE", 200},
			} {
				r.emit(appexecution.EventActionLog, map[string]any{"source": row.source, "sipMessage": map[string]any{
					"direction": row.direction, "messageType": "response", "method": row.method, "responseCode": row.code,
				}})
			}
			r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}}
	}
	code := command.execute([]string{"run", "scenario", "--db", db, "--expect-response", "BYE=200", "--expect-response", "INVITE=200"})
	if code != 1 || !strings.Contains(out.String(), "no received INVITE responses") || stderr.Len() != 0 {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, out.String(), stderr.String())
	}
}

func TestRunRejectsInvalidResponseExpectations(t *testing.T) {
	for _, expectation := range []string{"INVITE", "INVITE=99", "INVITE=700", "INV ITE=200", "INVITE=+200"} {
		t.Run(expectation, func(t *testing.T) {
			db := filepath.Join(t.TempDir(), "scenarios.db")
			var out, stderr bytes.Buffer
			code := newCLI(&out, &stderr).execute([]string{"run", "scenario", "--db", db, "--expect-response=" + expectation})
			if code != 2 || !strings.Contains(stderr.String(), "METHOD=CODE") {
				t.Fatalf("exit=%d stderr=%q", code, stderr.String())
			}
			if _, err := os.Stat(db); !os.IsNotExist(err) {
				t.Fatalf("invalid arguments opened the database: %v", err)
			}
		})
	}
}

func TestRunTimeoutWritesFailedVerdict(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sip.json")
	var out, stderr bytes.Buffer
	code := runScenarioWithRunner(&fakeRunner{}, runOptions{
		scenarioID: "idle", out: &out, errOut: &stderr, jsonOutput: true,
		timeout: time.Millisecond, timeoutSet: true, test: testOptions{jsonPath: path},
	})
	if code != 124 || stderr.Len() != 0 {
		t.Fatalf("exit=%d stderr=%q", code, stderr.String())
	}
	var event struct {
		Event string `json:"event"`
		Data  struct {
			Result    string `json:"result"`
			Execution string `json:"execution"`
		} `json:"data"`
	}
	dec := json.NewDecoder(&out)
	for dec.More() {
		if err := dec.Decode(&event); err != nil {
			t.Fatal(err)
		}
	}
	if event.Event != "scenario:verdict" || event.Data.Result != "FAIL" || event.Data.Execution != "timed_out" {
		t.Fatalf("incorrect final stream verdict: %+v", event)
	}
	if err := json.Unmarshal(readReportFixture(t, path), &event.Data); err != nil || event.Data.Execution != "timed_out" {
		t.Fatalf("incorrect timeout report: %+v (%v)", event.Data, err)
	}
}

func TestRunDoesNotReplaceExistingReport(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sip.xml")
	if err := os.WriteFile(path, []byte("prior report"), 0o600); err != nil {
		t.Fatal(err)
	}
	runner := &fakeRunner{start: func(r *fakeRunner, id string) error {
		r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}}
	var out, stderr bytes.Buffer
	code := runScenarioWithRunner(runner, runOptions{
		scenarioID: "completed", out: &out, errOut: &stderr, test: testOptions{junitPath: path},
	})
	if code != 1 || !strings.Contains(stderr.String(), path) {
		t.Fatalf("exit=%d stderr=%q", code, stderr.String())
	}
	if old := string(readReportFixture(t, path)); old != "prior report" {
		t.Fatalf("existing report was replaced: %q", old)
	}
}

func readReportFixture(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
