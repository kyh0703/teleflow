package main

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"teleflow/internal/adapters/sip/diago"
	appexecution "teleflow/internal/app/execution"
	"teleflow/internal/app/execution/cibundle"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

func TestCISuiteRunsAsteriskCasesOnWire(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_ASTERISK_CI_SUITE") != "1" {
		t.Skip("run with task test:sip:ci-suite")
	}
	const (
		username = "bundle-ci"
		password = "asterisk-bundle-fixture-only"
		cert     = "/tmp/echo-tls/cert.pem"
		key      = "/tmp/echo-tls/key.pem"
		call     = "CALL TX INVITE -> RX INVITE=200 -> TX ACK -> TX BYE -> RX BYE=200"
		audio    = "CALL TX INVITE -> RX INVITE=200 -> TX ACK -> RX AUDIO"
		busy     = "CALL TX INVITE -> RX INVITE=486 -> TX ACK"
	)
	dir := t.TempDir()
	tone, err := templates.PrepareBuiltInTone(dir)
	if err != nil {
		t.Fatal(err)
	}
	relayPort, connections := startCISuiteTLSRelay(t)
	caller := ciSuitePhone("caller", "8864", "UDP", "5060")
	caller.Data["registerAuth"] = true
	caller.Data["authId"], caller.Data["authPassword"] = username, password
	tlsPhone := ciSuitePhone("tls-caller", "9900", "TLS", relayPort)
	tlsPhone.Data["tlsServerName"], tlsPhone.Data["srtp"] = "localhost", true
	tlsPhone.Data["tlsCaFile"], tlsPhone.Data["tlsCertFile"], tlsPhone.Data["tlsKeyFile"] = cert, cert, key

	dial := func(id, number string) domain.FlowNode {
		return ciSuiteAction(id, "command", "MakeCall", map[string]any{"number": number})
	}
	wait := func(id, event string, fields map[string]any) domain.FlowNode {
		return ciSuiteAction(id, "event", event, fields)
	}
	play := func(id string) domain.FlowNode {
		return ciSuiteAction(id, "command", "PlayAudio", map[string]any{"filePath": tone, "measureRtp": true})
	}
	release := func(id string) domain.FlowNode {
		return ciSuiteAction(id, "command", "Release", nil)
	}
	normal := ciSuiteFlow([]domain.FlowNode{caller, dial("dial", "600"), wait("connected", "Connected", nil), play("play"), release("release")})
	busyFlow := ciSuiteFlow([]domain.FlowNode{caller, dial("dial", "602"), wait("rejected", "Connected", nil), release("after-rejection")})
	busyFlow.Edges[2].SourceHandle = "failure"
	noAnswer := ciSuiteFlow(
		[]domain.FlowNode{caller, dial("dial", "603"), wait("connected", "Connected", nil), play("play"), release("release")},
		[]domain.FlowNode{
			ciSuitePhone("primary", "1001", "UDP", "5060"),
			wait("incoming", "Incoming", map[string]any{"matchMode": "any_caller", "calledNumber": "1001"}),
			ciSuiteAction("ring", "command", "Ringing", nil),
			wait("cancel", "Disconnected", map[string]any{"requireCancel": true}),
		},
	)
	const cutNodeID = "tls-release-before-cut"
	tlsReconnect := ciSuiteFlow([]domain.FlowNode{
		tlsPhone,
		dial("tls-dial-before-cut", "600"), wait("tls-connected-before-cut", "Connected", nil), play("tls-play-before-cut"), release(cutNodeID),
		dial("tls-dial-after-cut", "600"), wait("tls-connected-after-cut", "Connected", nil), play("tls-play-after-cut"), release("tls-release-after-cut"),
	})
	fixtures := []struct {
		id       string
		flow     domain.FlowData
		rules    []string
		gate     string
		answered int
		audible  int
	}{
		{"normal", normal, []string{"REGISTER=200", call, audio}, "asr>=100", 1, 1},
		{"busy", busyFlow, []string{busy}, "", 0, 0},
		{"no-answer", noAnswer, []string{
			"CALL RX INVITE -> TX INVITE=180 -> RX CANCEL -> TX CANCEL=200 -> TX INVITE=487 -> RX ACK",
			"CALL TX INVITE -> RX INVITE=180 -> RX INVITE=200 -> TX ACK -> TX BYE -> RX BYE=200", audio,
		}, "", 1, 1},
		{"tls-reconnect", tlsReconnect, []string{"REGISTER=200", call, audio}, "tls-reconnects>=1", 2, 2},
	}
	setAuth := func(prefix string) {
		t.Setenv(prefix+"NODE_1_AUTH_USERNAME", username)
		t.Setenv(prefix+"NODE_1_AUTH_PASSWORD", password)
	}
	setAuth("TELEFLOW_CASE_NORMAL_")
	setAuth("TELEFLOW_CASE_BUSY_")
	setAuth("TELEFLOW_CASE_NO_ANSWER_")
	t.Setenv("TELEFLOW_NODE_1_AUTH_PASSWORD", "wrong-unscoped-password")
	t.Setenv("TELEFLOW_CASE_NORMAL_NODE_4_AUDIO_FILE", tone)
	t.Setenv("TELEFLOW_CASE_NO_ANSWER_NODE_4_AUDIO_FILE", tone)
	t.Setenv("TELEFLOW_CASE_TLS_RECONNECT_NODE_1_TLS_CA_FILE", cert)
	t.Setenv("TELEFLOW_CASE_TLS_RECONNECT_NODE_1_TLS_CERT_FILE", cert)
	t.Setenv("TELEFLOW_CASE_TLS_RECONNECT_NODE_1_TLS_KEY_FILE", key)
	t.Setenv("TELEFLOW_CASE_TLS_RECONNECT_NODE_4_AUDIO_FILE", tone)
	t.Setenv("TELEFLOW_CASE_TLS_RECONNECT_NODE_8_AUDIO_FILE", tone)

	private := []string{username, password, "wrong-unscoped-password", dir + string(filepath.Separator), cert, key, "Via: SIP/2.0", "Authorization: Digest", "a=crypto:", `"raw":`}
	ids := make([]string, 0, len(fixtures))
	for _, fixture := range fixtures {
		ciSuiteWriteBundle(t, dir, fixture.id, fixture.flow, fixture.rules, fixture.gate)
		ids = append(ids, fixture.id)
	}
	manifest := ciSuiteWriteManifest(t, dir, "asterisk", ids...)
	out := os.Getenv("TELEFLOW_TEST_ASTERISK_CI_SUITE_OUTPUT")
	if out == "" {
		out = filepath.Join(dir, "reports")
	}
	cut := make(chan error, 1)
	var stdout, stderr bytes.Buffer
	cli := newCLI(&stdout, &stderr)
	cli.defaultDBPath = func() (string, error) {
		t.Fatal("suite run tried to look up the scenario database")
		return "", nil
	}
	newRunner := cli.newRunner
	cli.newRunner = func(repo ports.ScenarioRepository) scenarioRunner {
		return ciSuiteObservedRunner{newRunner(repo), func(name string, data map[string]any) {
			if name == diago.EventNodeState && data["nodeId"] == cutNodeID && data["newState"] == diago.NodeStateCompleted {
				cut <- disconnectCISuiteTLS(t.Context(), connections)
			}
		}}
	}
	if code := cli.execute([]string{"run", "--suite", manifest, "--output-dir", out, "--timeout", "9s"}); code != exitSuccess {
		t.Fatalf("Asterisk suite exited %d:\n%s\n%s", code, &stdout, &stderr)
	}
	select {
	case err := <-cut:
		if err != nil {
			t.Fatal(err)
		}
	default:
		t.Fatal("the first TLS call never reached the socket cut")
	}
	select {
	case <-connections:
	default:
		t.Fatal("the second TLS call did not establish a new connection through the relay")
	}

	ciSuiteCheckAggregate(t, out, private, "PASS", ids, nil)
	for _, fixture := range fixtures {
		t.Run(fixture.id, func(t *testing.T) {
			result := ciSuiteReadCase(t, out, fixture.id, private)
			if result.Result != "PASS" || result.Execution != "completed" || result.LogRunID != "" || result.Metrics.Answered != fixture.answered {
				t.Fatalf("unexpected SIP result: %+v", result)
			}
			audible, checks := 0, 0
			for _, rule := range fixture.rules {
				if !strings.HasPrefix(rule, "CALL ") {
					continue
				}
				if checks >= len(result.CallChecks) {
					t.Fatalf("missing SIP sequence %q", rule)
				}
				check := result.CallChecks[checks]
				checks++
				if check.Rule != rule || !check.Passed || check.PassedCalls != check.Calls || check.Calls != max(1, fixture.answered) {
					t.Fatalf("SIP sequence did not pass on the expected calls: %+v", check)
				}
				for _, evidence := range check.Audio {
					if evidence.Audio.Status == "audible" && evidence.CallID != "" {
						audible++
					}
				}
			}
			if audible != fixture.audible {
				t.Fatalf("got %d audible calls; want %d: %+v", audible, fixture.audible, result.CallChecks)
			}
			if fixture.id == "tls-reconnect" {
				if len(result.Gates) != 1 || result.Gates[0].Metric != "tls-reconnects" || !result.Gates[0].Passed || result.Gates[0].Actual == nil || *result.Gates[0].Actual < 1 {
					t.Fatalf("did not prove a SIP request on the new TLS connection: %+v", result.Gates)
				}
			}
		})
	}

	t.Run("preserves-wire-failure", func(t *testing.T) {
		const badID = "wrong-busy-expectation"
		const expected = "RX INVITE=603"
		ciSuiteWriteBundle(t, dir, badID, busyFlow, []string{busy, "CALL TX INVITE -> " + expected + " -> TX ACK"}, "")
		t.Setenv("TELEFLOW_CASE_WRONG_BUSY_EXPECTATION_NODE_1_AUTH_USERNAME", username)
		t.Setenv("TELEFLOW_CASE_WRONG_BUSY_EXPECTATION_NODE_1_AUTH_PASSWORD", password)
		ids := []string{badID, "busy"}
		manifest := ciSuiteWriteManifest(t, dir, "wrong-expectation", ids...)
		out := filepath.Join(dir, "failed-reports")
		stdout.Reset()
		stderr.Reset()
		if code := cli.execute([]string{"run", "--suite", manifest, "--output-dir", out, "--timeout", "5s"}); code != exitFailure {
			t.Fatalf("wrong expectation returned %d:\n%s\n%s", code, &stdout, &stderr)
		}
		result := ciSuiteReadCase(t, out, badID, private)
		if result.Result != "FAIL" || result.Execution != "completed" || len(result.CallChecks) != 2 || !result.CallChecks[0].Passed || len(result.CallChecks[1].Failures) != 1 {
			t.Fatalf("expected a failed assertion about the completed busy call: %+v", result)
		}
		failure := result.CallChecks[1].Failures[0]
		if failure.CallID == "" || failure.Step != expected || failure.Observed != "RX INVITE=486" {
			t.Fatalf("expected a wrong final response linked to the busy dialog: %+v", failure)
		}
		ciSuiteCheckAggregate(t, out, private, "FAIL", ids, []string{failure.CallID, failure.Step, failure.Observed})
		if result := ciSuiteReadCase(t, out, "busy", private); result.Result != "PASS" || result.Execution != "completed" {
			t.Fatalf("the next case did not finish after the first failed: %+v", result)
		}
	})
}

func ciSuitePhone(id, extension, transport, port string) domain.FlowNode {
	return domain.FlowNode{ID: id, Type: "phone", Data: map[string]any{
		"dn": extension, "register": true, "pbxHost": "127.0.0.1", "pbxPort": port, "pbxTransport": transport, "codecs": []string{"PCMU"},
	}}
}

func ciSuiteAction(id, kind, action string, fields map[string]any) domain.FlowNode {
	if fields == nil {
		fields = make(map[string]any, 2)
	}
	fields[kind] = action
	if kind == "event" {
		fields["timeout"] = 6000
	}
	return domain.FlowNode{ID: id, Type: kind, Data: fields}
}

func ciSuiteFlow(chains ...[]domain.FlowNode) domain.FlowData {
	var flow domain.FlowData
	for _, chain := range chains {
		flow.Nodes = append(flow.Nodes, chain...)
		for i := 1; i < len(chain); i++ {
			flow.Edges = append(flow.Edges, domain.FlowEdge{ID: chain[i].ID, Source: chain[i-1].ID, Target: chain[i].ID})
		}
	}
	return flow
}

func ciSuiteWriteBundle(t *testing.T, dir, id string, flow domain.FlowData, rules []string, gate string) {
	t.Helper()
	body, err := json.Marshal(flow)
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := cibundle.Export(scenariodomain.Scenario{ID: id, Name: id, FlowData: string(body)}, rules, gate)
	if err != nil {
		t.Fatalf("export %s: %v", id, err)
	}
	var artifact bytes.Buffer
	if err := bundle.Write(&artifact); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, id+".json"), artifact.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
}

func ciSuiteWriteManifest(t *testing.T, dir, name string, ids ...string) string {
	t.Helper()
	type entry struct {
		ID     string `json:"id"`
		Bundle string `json:"bundle"`
	}
	manifest := struct {
		Version int     `json:"version"`
		Cases   []entry `json:"cases"`
	}{Version: 1, Cases: make([]entry, len(ids))}
	for i, id := range ids {
		manifest.Cases[i] = entry{ID: id, Bundle: id + ".json"}
	}
	body, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, name+".json")
	if err := os.WriteFile(path, body, 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func ciSuiteReadArtifact(t *testing.T, dir, name string, private []string) []byte {
	t.Helper()
	body, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		t.Fatal(err)
	}
	for _, text := range private {
		if bytes.Contains(body, []byte(text)) {
			t.Fatalf("%s exposed a runner input or raw SIP packet", name)
		}
	}
	return body
}

func ciSuiteReadCase(t *testing.T, dir, id string, private []string) runReport {
	t.Helper()
	body := ciSuiteReadArtifact(t, dir, filepath.Join(id, "sip-result.json"), private)
	var result runReport
	if err := json.Unmarshal(body, &result); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"sip-result.html", "sip-result.xml"} {
		body := ciSuiteReadArtifact(t, dir, filepath.Join(id, name), private)
		if !bytes.Contains(body, []byte(id)) {
			t.Fatalf("%s does not identify its case %s", name, id)
		}
	}
	return result
}

func ciSuiteCheckAggregate(t *testing.T, dir string, private []string, verdict string, ids []string, failure []string) {
	t.Helper()
	body := ciSuiteReadArtifact(t, dir, "suite-result.json", private)
	var result struct {
		Result string `json:"result"`
		Cases  []struct {
			ID        string `json:"id"`
			Result    string `json:"result"`
			ExitCode  *int   `json:"exitCode"`
			JSONPath  string `json:"jsonPath"`
			HTMLPath  string `json:"htmlPath"`
			JUnitPath string `json:"junitPath"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(body, &result); err != nil || result.Result != verdict || len(result.Cases) != len(ids) {
		t.Fatalf("unexpected aggregate JSON: %s (%v)", body, err)
	}
	for i, item := range result.Cases {
		wantResult, wantCode := "PASS", 0
		if i == 0 && verdict == "FAIL" {
			wantResult, wantCode = "FAIL", 1
		}
		if item.ID != ids[i] || item.Result != wantResult || item.ExitCode == nil || *item.ExitCode != wantCode {
			t.Fatalf("unexpected aggregate case at position %d: %s", i, body)
		}
		base := ids[i] + "/sip-result."
		if item.JSONPath != base+"json" || item.HTMLPath != base+"html" || item.JUnitPath != base+"xml" {
			t.Fatalf("aggregate JSON omits relative artifact paths for %s: %+v", ids[i], item)
		}
	}
	body = ciSuiteReadArtifact(t, dir, "suite-result.xml", private)
	var junit struct {
		XMLName  xml.Name `xml:"testsuite"`
		Tests    int      `xml:"tests,attr"`
		Failures int      `xml:"failures,attr"`
		Cases    []struct {
			Name    string `xml:"name,attr"`
			Failure *struct {
				Message string `xml:"message,attr"`
				Details string `xml:",chardata"`
			} `xml:"failure"`
		} `xml:"testcase"`
	}
	wantFailures := 0
	if verdict == "FAIL" {
		wantFailures = 1
	}
	if err := xml.Unmarshal(body, &junit); err != nil || junit.Tests != len(ids) || junit.Failures != wantFailures || len(junit.Cases) != len(ids) {
		t.Fatalf("unexpected aggregate JUnit: %s (%v)", body, err)
	}
	for i, item := range junit.Cases {
		wantFail := i == 0 && verdict == "FAIL"
		if item.Name != ids[i] || (item.Failure != nil) != wantFail {
			t.Fatalf("unexpected aggregate JUnit case at position %d: %s", i, body)
		}
		if wantFail {
			detail := []byte(item.Failure.Message + "\n" + item.Failure.Details)
			for _, text := range failure {
				if !bytes.Contains(detail, []byte(text)) {
					t.Fatalf("aggregate JUnit lost the original failure detail %q: %s", text, detail)
				}
			}
		}
	}
}

type ciSuiteObservedRunner struct {
	scenarioRunner
	observe ciSuiteObserver
}

type ciSuiteObserver func(name string, data map[string]any)

func (observe ciSuiteObserver) Emit(name string, data map[string]any) { observe(name, data) }

func (r ciSuiteObservedRunner) SetEventEmitter(next appexecution.EventEmitter) {
	r.scenarioRunner.SetEventEmitter(ciSuiteObserver(func(name string, data map[string]any) {
		r.observe(name, data)
		next.Emit(name, data)
	}))
}

type ciSuiteTLSConnection struct {
	client *net.TCPConn
	closed <-chan struct{}
}

func startCISuiteTLSRelay(t *testing.T) (string, <-chan ciSuiteTLSConnection) {
	t.Helper()
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	accepted := make(chan ciSuiteTLSConnection, 2)
	var relay sync.WaitGroup
	t.Cleanup(func() {
		cancel()
		_ = listener.Close()
		relay.Wait()
	})
	relay.Go(func() {
		for {
			client, err := listener.AcceptTCP()
			if err != nil {
				return
			}
			relay.Go(func() {
				defer client.Close()
				dialer := net.Dialer{Timeout: time.Second}
				pbx, err := dialer.DialContext(ctx, "tcp4", "127.0.0.1:5061")
				if err != nil {
					if ctx.Err() == nil {
						t.Errorf("relay dial to Asterisk TLS: %v", err)
					}
					return
				}
				defer pbx.Close()
				stop := context.AfterFunc(ctx, func() {
					_ = client.Close()
					_ = pbx.Close()
				})
				defer stop()
				closed := make(chan struct{})
				select {
				case accepted <- ciSuiteTLSConnection{client, closed}:
				case <-ctx.Done():
					return
				}
				var downstream sync.WaitGroup
				downstream.Go(func() {
					_, _ = io.Copy(client, pbx)
					_ = client.CloseWrite()
				})
				_, _ = io.Copy(pbx, client)
				_ = pbx.Close()
				_ = client.Close()
				downstream.Wait()
				close(closed)
			})
		}
	})
	return strconv.Itoa(listener.Addr().(*net.TCPAddr).Port), accepted
}

func disconnectCISuiteTLS(parent context.Context, connections <-chan ciSuiteTLSConnection) error {
	ctx, cancel := context.WithTimeout(parent, 2*time.Second)
	defer cancel()
	var original ciSuiteTLSConnection
	select {
	case original = <-connections:
	case <-ctx.Done():
		return fmt.Errorf("no original TLS connection to cut: %w", ctx.Err())
	}
	if err := original.client.CloseWrite(); err != nil {
		return fmt.Errorf("cut the original TLS connection: %w", err)
	}
	select {
	case <-original.closed:
		return nil
	case <-ctx.Done():
		return fmt.Errorf("client did not close the disconnected TLS socket: %w", ctx.Err())
	}
}
