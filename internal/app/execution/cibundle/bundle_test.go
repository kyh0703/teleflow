package cibundle

import (
	"bytes"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

const fixture = `{
  "nodes": [
    {"id":"phone","type":"phone","position":{"x":12,"desktop":"private-position"},"data":{"dn":"1001","registerAuth":true,"authId":"desktop-account","authPassword":"desktop-token","pbxHost":"pbx.example.test","pbxPort":"5061","pbxTransport":"TLS","tlsCaFile":"/desktop/ca.pem","tlsCertFile":"/desktop/cert.pem","tlsKeyFile":"/desktop/key.pem","srtp":true,"useCustomLocalEndpoint":true,"localPort":"5080","localIp":"127.0.0.2","natBindIp":"192.0.2.2","codecs":["PCMA",{"secret":"private-codec-data"}],"unknown":{"value":"private-nested"}}},
    {"id":"dial","type":"command","data":{"command":"MakeCall","targetUri":"sips:1002@pbx.example.test;transport=tls","callId":"outbound","sessionExpires":"180","timeout":3300,"warnRtp":false}},
    {"id":"audio","type":"command","data":{"command":"PlayAudio","filePath":"/desktop/clip.wav","measureRtp":true,"autoRecoverRtp":true}},
    {"id":"ring","type":"command","data":{"command":"Ringing","filePath":"/desktop/early.wav"}},
    {"id":"stray","type":"command","data":{"command":"unknown","number":"private-unreachable"}}
  ],
  "edges":[{"id":"e1","source":"phone","target":"dial"},{"id":"e2","source":"dial","target":"audio"},{"id":"e3","source":"dial","target":"ring","data":{"branchType":"failure","notes":{"value":"private-edge"}}}]
}`

func TestBundleRoundTripCompilesRunnerEquivalentGraph(t *testing.T) {
	t.Parallel()
	scenario := scenariodomain.Scenario{ID: "scenario-1", Name: "TLS and media", ProjectID: "desktop-project", FlowData: fixture}
	wantExpectations := []string{"INVITE=200", "  BYE=200  "}
	const wantGate = "asr>=95, p95<=350"
	b, err := Export(scenario, wantExpectations, wantGate)
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := b.Write(&out); err != nil {
		t.Fatal(err)
	}
	for _, private := range []string{"desktop-project", "desktop-account", "desktop-token", "/desktop/", "127.0.0.2", "192.0.2.2", "private-codec-data", "private-nested", "private-position", "private-edge", "private-unreachable"} {
		if strings.Contains(out.String(), private) {
			t.Errorf("bundle contains private data %q", private)
		}
	}
	read, err := Decode(&out)
	if err != nil {
		t.Fatal(err)
	}
	if read.Gate != wantGate || !reflect.DeepEqual(read.Expectations, wantExpectations) {
		t.Fatalf("rules changed: %q; %v", read.Gate, read.Expectations)
	}
	runner := map[string]string{
		"TELEFLOW_NODE_1_AUTH_USERNAME": "runner-account", "TELEFLOW_NODE_1_AUTH_PASSWORD": "runner-token",
		"TELEFLOW_NODE_1_TLS_CA_FILE": "/runner/ca.pem", "TELEFLOW_NODE_1_TLS_CERT_FILE": "/runner/cert.pem", "TELEFLOW_NODE_1_TLS_KEY_FILE": "/runner/key.pem",
		"TELEFLOW_NODE_1_LOCAL_IP": "127.0.0.3", "TELEFLOW_NODE_1_NAT_BIND_IP": "192.0.2.3",
		"TELEFLOW_NODE_3_AUDIO_FILE": "/runner/clip.wav", "TELEFLOW_NODE_4_AUDIO_FILE": "/runner/early.wav",
	}
	resolved, err := read.Resolve(func(name string) (string, bool) { value, ok := runner[name]; return value, ok })
	if err != nil {
		t.Fatal(err)
	}
	if resolved.ID != scenario.ID || resolved.Name != scenario.Name {
		t.Fatalf("scenario identity changed: %q %q", resolved.ID, resolved.Name)
	}
	graph, err := compiler.ParseScenario(resolved.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	cfg := graph.Instances["phone"].Config
	if cfg.PBXHost != "pbx.example.test" || cfg.PBXPort != "5061" || cfg.PBXTransport != "TLS" || !cfg.SRTP ||
		!cfg.RegisterAuth || cfg.AuthID != "runner-account" || cfg.AuthPassword != "runner-token" ||
		cfg.TLSCAFile != "/runner/ca.pem" || cfg.TLSCertFile != "/runner/cert.pem" || cfg.TLSKeyFile != "/runner/key.pem" ||
		cfg.LocalIP != "127.0.0.3" || cfg.NATBindIP != "192.0.2.3" || cfg.LocalPort != 5080 || !reflect.DeepEqual(cfg.Codecs, []string{"PCMA"}) {
		t.Fatalf("resolved phone configuration: %+v", cfg)
	}
	dial := graph.Nodes["dial"]
	if len(graph.Nodes) != 3 || dial.TargetURI != "sips:1002@pbx.example.test;transport=tls" || dial.CallID != "outbound" ||
		dial.Timeout.Milliseconds() != 3300 || dial.Data["warnRtp"] != false || dial.Data["sessionExpires"] != "180" || dial.SuccessNext == nil || dial.FailureNext == nil ||
		dial.SuccessNext.FilePath != "/runner/clip.wav" || dial.SuccessNext.Data["measureRtp"] != true ||
		dial.SuccessNext.Data["autoRecoverRtp"] != true || dial.FailureNext.FilePath != "/runner/early.wav" {
		t.Fatalf("resolved call chain: %+v", dial)
	}
}

func TestBundlePreservesPeerHangupWait(t *testing.T) {
	const flow = `{"nodes":[
		{"id":"phone","type":"trunk","data":{"pbxHost":"127.0.0.1"}},
		{"id":"dial","type":"command","data":{"command":"MakeCall","number":"200"}},
		{"id":"connected","type":"event","data":{"event":"Connected"}},
		{"id":"wait","type":"event","data":{"event":"Disconnected","waitForPeerHangup":true,"measureRtp":true}}
	],"edges":[{"source":"phone","target":"dial"},{"source":"dial","target":"connected"},{"source":"connected","target":"wait"}]}`
	b, err := Export(scenariodomain.Scenario{ID: "peer", Name: "Peer BYE", FlowData: flow}, []string{"INVITE=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := b.Write(&out); err != nil {
		t.Fatal(err)
	}
	decoded, err := Decode(&out)
	if err != nil {
		t.Fatal(err)
	}
	resolved, err := decoded.Resolve(func(string) (string, bool) { return "", false })
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(resolved.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	if wait := graph.Nodes["wait"]; wait == nil || wait.Timeout != 0 || wait.Data["waitForPeerHangup"] != true || wait.Data["measureRtp"] != true {
		t.Fatalf("lost peer-controlled measurement: %+v", wait)
	}
}

func TestBundleUsesRunnerCSVAndDoesNotExposeFileErrors(t *testing.T) {
	t.Parallel()
	scenario := scenariodomain.Scenario{FlowData: `{"nodes":[
      {"id":"pool","type":"trunkPool","data":{"pbxHost":"pbx.example.test","cps":2,"maxCall":4,"concurrencyCall":1,"valuesCsv":"dial\n93005550000\n","valuesEachRowOnce":true,"loadPlan":{"durationSeconds":45,"maxFailures":3}}},
      {"id":"dial","type":"command","data":{"command":"MakeCall","number":"{{dial}}"}}
    ],"edges":[{"id":"a","source":"pool","target":"dial"}]}`}
	b, err := Export(scenario, []string{"INVITE=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := b.Write(&out); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), `"maxFailures"`) || !strings.Contains(out.String(), `"durationSeconds"`) {
		t.Fatal("export discarded load safety limits")
	}
	if strings.Contains(out.String(), "93005550000") {
		t.Fatal("bundle contains original values rows")
	}
	read, err := Decode(&out)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "private-ci-values.csv")
	lookup := func(name string) (string, bool) { return path, name == "TELEFLOW_NODE_1_VALUES_CSV_FILE" }
	if _, err := read.Resolve(lookup); err == nil || strings.Contains(err.Error(), path) || !strings.Contains(err.Error(), "TELEFLOW_NODE_1_VALUES_CSV_FILE") {
		t.Fatalf("unexpected missing-file error: %v", err)
	}
	for _, tc := range []struct{ name, contents string }{
		{"oversized", strings.Repeat("X", domain.MaxValuesBytes+1)},
		{"malformed row", "dial\nprivate@runner-value\n"},
		{"private header", "private_runner_header\n11\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := os.WriteFile(path, []byte(tc.contents), 0600); err != nil {
				t.Fatal(err)
			}
			if _, err := read.Resolve(lookup); err == nil || strings.Contains(err.Error(), path) || strings.Contains(err.Error(), "private") {
				t.Fatalf("unexpected CSV failure: %v", err)
			}
		})
	}
	if err := os.WriteFile(path, []byte("dial\n21\n22\n"), 0600); err != nil {
		t.Fatal(err)
	}
	resolved, err := read.Resolve(lookup)
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(resolved.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	pool := graph.Instances["pool"].Pool
	if pool.MaxCalls != 2 || !pool.Values.EachRowOnce || pool.Values.Row(1)["dial"] != "22" {
		t.Fatalf("resolved pool did not use the runner CSV: %+v", pool)
	}
}

func TestDecodeRejectsUntrustedBundleData(t *testing.T) {
	t.Parallel()
	const valid = `{"version":1,"scenario":{"id":"suite","name":"suite","flow":{"nodes":[{"id":"a","type":"phone","data":{"dn":"1001","registerAuth":true}},{"id":"audio","type":"command","data":{"command":"PlayAudio"}}],"edges":[{"source":"a","target":"audio"}]}},"expectations":["INVITE=200"],"inputs":[{"node":1,"role":"authPassword","env":"TELEFLOW_NODE_1_AUTH_PASSWORD","kind":"value"},{"node":2,"role":"audioFile","env":"TELEFLOW_NODE_2_AUDIO_FILE","kind":"path"}]}`
	for _, tc := range []struct{ name, old, new string }{
		{"version", `"version":1`, `"version":99`},
		{"unknown nested key", `"dn":"1001"`, `"dn":"1001","secrets":{"token":"private-value"}`},
		{"nested scalar smuggling", `"dn":"1001"`, `"dn":{"access":"private-value"}`},
		{"inline auth", `"dn":"1001"`, `"dn":"1001","authPassword":"private-value"`},
		{"inline tls", `"dn":"1001"`, `"dn":"1001","tlsKeyFile":"/private-value"`},
		{"inline csv", `"dn":"1001"`, `"dn":"1001","valuesCsv":"private-value"`},
		{"inline media", `"command":"PlayAudio"`, `"command":"PlayAudio","filePath":"/private-value"`},
		{"env remap", "TELEFLOW_NODE_1_AUTH_PASSWORD", "private-value"},
		{"binding another field", `"role":"audioFile"`, `"role":"tlsKeyFile"`},
		{"missing password", `{"node":1,"role":"authPassword","env":"TELEFLOW_NODE_1_AUTH_PASSWORD","kind":"value"},`, ""},
		{"missing configured username", `"registerAuth":true}}`, `"registerAuth":true},"runnerInputs":["authUsername"]}`},
		{"missing tls listener files", `"registerAuth":true`, `"registerAuth":true,"pbxTransport":"TLS"`},
		{"missing media", `,{"node":2,"role":"audioFile","env":"TELEFLOW_NODE_2_AUDIO_FILE","kind":"path"}`, ""},
		{"duplicate key", `"data":{"dn"`, `"data":{"authPassword":"private-value"},"data":{"dn"`},
		{"no assertions", `,"expectations":["INVITE=200"]`, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Decode(strings.NewReader(strings.Replace(valid, tc.old, tc.new, 1)))
			if err == nil || strings.Contains(err.Error(), "private-value") {
				t.Fatalf("expected redacted decode failure, got %v", err)
			}
		})
	}
	for _, raw := range []string{valid + ` {}`, valid + ` private-value`, strings.Repeat(" ", (4<<20)+1)} {
		if _, err := Decode(strings.NewReader(raw)); err == nil || strings.Contains(err.Error(), "private-value") {
			t.Fatalf("expected redacted decode failure, got %v", err)
		}
	}
	b, err := Decode(strings.NewReader(valid))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.Resolve(nil); err == nil || !strings.Contains(err.Error(), "TELEFLOW_NODE_1_AUTH_PASSWORD") {
		t.Fatalf("expected the missing input name, got %v", err)
	}
	if _, err := b.Resolve(func(string) (string, bool) { return "private-value\n", true }); err == nil || strings.Contains(err.Error(), "private-value") {
		t.Fatalf("expected redacted environment failure, got %v", err)
	}
}

func TestExportRejectsCredentialsInSIPTargets(t *testing.T) {
	t.Parallel()
	for _, target := range []string{"sips:1002:private-value@pbx.example.test", "sips:1002@pbx.example.test?Authorization=private-value"} {
		scenario := scenariodomain.Scenario{FlowData: strings.Replace(fixture, "sips:1002@pbx.example.test;transport=tls", target, 1)}
		if _, err := Export(scenario, []string{"INVITE=200"}, ""); err == nil || strings.Contains(err.Error(), "private-value") {
			t.Fatalf("expected redacted target failure, got %v", err)
		}
	}
}

func TestExportRejectsInvalidCompilerFlowAndRulesWithoutQuotingValues(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name  string
		flow  string
		rules []string
		gate  string
	}{
		{name: "unknown compiler command", flow: strings.Replace(fixture, `"MakeCall"`, `"private-value"`, 1), rules: []string{"INVITE=200"}},
		{name: "expectation", flow: fixture, rules: []string{"CALL private-value"}},
		{name: "gate", flow: fixture, gate: "private-value"},
		{name: "cycle", flow: strings.Replace(fixture, `{"id":"e3"`, `{"id":"cycle","source":"audio","target":"dial"},{"id":"e3"`, 1), rules: []string{"INVITE=200"}},
		{name: "no assertions", flow: fixture},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := Export(scenariodomain.Scenario{FlowData: tc.flow}, tc.rules, tc.gate); err == nil || strings.Contains(err.Error(), "private-value") {
				t.Fatalf("expected redacted export failure, got %v", err)
			}
		})
	}
}
