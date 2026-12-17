package cibundle

import (
	"bytes"
	"strings"
	"testing"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/scenario/domain"
)

func TestWebSocketBundleKeepsPathButNotLocalTLSFiles(t *testing.T) {
	flow := strings.NewReplacer(`"pbxTransport":"TLS"`, `"pbxTransport":"WSS","wsPath":"/sip/ws"`, "transport=tls", "transport=ws").Replace(fixture)
	bundle, err := Export(domain.Scenario{ID: "lab", Name: "WSS", FlowData: flow}, []string{"INVITE=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := bundle.Write(&buf); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(buf.String(), "/desktop/") {
		t.Fatal("WSS certificate paths leaked into portable data")
	}
	if _, err := Decode(strings.NewReader(strings.Replace(buf.String(), "/sip/ws", "/ws?secret=token", 1))); err == nil || strings.Contains(err.Error(), "token") {
		t.Fatalf("unsafe WebSocket path not rejected safely: %v", err)
	}
	imported, err := Decode(&buf)
	if err != nil {
		t.Fatal(err)
	}
	resolved, err := imported.Resolve(func(name string) (string, bool) {
		if strings.HasSuffix(name, "_IP") {
			return "127.0.0.1", true
		}
		return "/runner/" + name, true
	})
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(resolved.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	cfg := graph.Instances["phone"].Config
	if cfg.WSPath != "/sip/ws" || cfg.PBXTransport != "WSS" || cfg.TLSKeyFile != "/runner/TELEFLOW_NODE_1_TLS_KEY_FILE" || cfg.TLSCertFile != "/runner/TELEFLOW_NODE_1_TLS_CERT_FILE" || cfg.TLSCAFile != "/runner/TELEFLOW_NODE_1_TLS_CA_FILE" {
		t.Fatal("CI failed to restore WSS transport, path or certificate inputs")
	}
}
