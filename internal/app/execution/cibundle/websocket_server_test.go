package cibundle

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"

	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/scenario/domain"
)

func serverBundle(t *testing.T, kind, transport string, webRTC bool) []byte {
	t.Helper()
	req := templates.Request{
		Name: "Handset", Kind: kind, Transport: transport, Extension: "100", WSPeerDN: "200",
		LocalPort: 8080, WSPath: "/sip", WSWebRTC: webRTC,
	}
	if transport == "WSS" {
		req.TLSCertFile, req.TLSKeyFile = "/desktop/cert.pem", "/desktop/key.pem"
	}
	built, err := templates.Build(req, 0)
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := Export(domain.Scenario{ID: "ws", Name: built.Name, FlowData: built.FlowData}, []string{"INVITE=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := bundle.Write(&buf); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestWebSocketServerBundleRoundTrip(t *testing.T) {
	for _, tc := range []struct {
		kind, transport string
		webRTC          bool
	}{
		{templates.WSIncoming, "WS", true},
		{templates.WSOutgoing, "WS", false},
		{templates.WSIncoming, "WSS", false},
		{templates.WSOutgoing, "WSS", true},
	} {
		t.Run(tc.kind+"/"+tc.transport, func(t *testing.T) {
			raw := serverBundle(t, tc.kind, tc.transport, tc.webRTC)
			if bytes.Contains(raw, []byte("127.0.0.1")) || bytes.Contains(raw, []byte("/desktop/")) {
				t.Fatal("portable server exposed the listener address or desktop files")
			}
			bundle, err := Decode(bytes.NewReader(raw))
			if err != nil {
				t.Fatal(err)
			}
			runner := map[string]string{"TELEFLOW_NODE_1_LOCAL_IP": "127.0.0.1"}
			if tc.transport == "WSS" {
				runner["TELEFLOW_NODE_1_TLS_CERT_FILE"] = "/runner/cert.pem"
				runner["TELEFLOW_NODE_1_TLS_KEY_FILE"] = "/runner/key.pem"
			}
			resolved, err := bundle.Resolve(func(key string) (string, bool) { v, ok := runner[key]; return v, ok })
			if err != nil {
				t.Fatal(err)
			}
			graph, err := compiler.ParseScenario(resolved.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			chain := graph.Instances["ws-phone"]
			cfg := chain.Config
			if cfg.Register || cfg.DN != "100" || cfg.WSPeerDN != "200" || cfg.WSWebRTC != tc.webRTC ||
				cfg.LocalIP != "127.0.0.1" || cfg.LocalPort != 8080 || cfg.WSPath != "/sip" || cfg.PBXTransport != tc.transport ||
				cfg.TLSCertFile != runner["TELEFLOW_NODE_1_TLS_CERT_FILE"] || cfg.TLSKeyFile != runner["TELEFLOW_NODE_1_TLS_KEY_FILE"] {
				t.Fatal("runner did not restore the listener, handset, media mode or local TLS files")
			}
			start := chain.StartNodes[0]
			if tc.kind == templates.WSIncoming && start.Event != "Incoming" || tc.kind == templates.WSOutgoing && (start.Command != "MakeCall" || start.Number != "200") {
				t.Fatal("runner changed the call direction or handset target")
			}
			var portable bytes.Buffer
			if err := bundle.Write(&portable); err != nil || bytes.Contains(portable.Bytes(), []byte("/runner/")) || bytes.Contains(portable.Bytes(), []byte("127.0.0.1")) {
				t.Fatalf("runner inputs escaped into a subsequent export: %v", err)
			}
		})
	}
}

func editServerBundle(t *testing.T, raw []byte, edit func(*document)) []byte {
	t.Helper()
	var doc document
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	edit(&doc)
	payload, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	return payload
}

func TestWebSocketServerBundleRejectsTampering(t *testing.T) {
	raw := serverBundle(t, templates.WSOutgoing, "WSS", true)
	for _, tc := range []struct {
		name string
		edit func(*document)
	}{
		{"non-phone", func(d *document) { d.Scenario.Flow.Nodes[0].Type = "sipInstance" }},
		{"missing peer", func(d *document) { delete(d.Scenario.Flow.Nodes[0].Data, "wsPeerDn") }},
		{"non-string peer", func(d *document) { d.Scenario.Flow.Nodes[0].Data["wsPeerDn"] = 200 }},
		{"credential in peer", func(d *document) { d.Scenario.Flow.Nodes[0].Data["wsPeerDn"] = "user:private@pbx" }},
		{"empty peer", func(d *document) { d.Scenario.Flow.Nodes[0].Data["wsPeerDn"] = "" }},
		{"fractional port", func(d *document) { d.Scenario.Flow.Nodes[0].Data["localPort"] = 8080.5 }},
		{"invalid codec", func(d *document) { d.Scenario.Flow.Nodes[0].Data["codecs"] = []string{"private"} }},
		{"media type", func(d *document) { d.Scenario.Flow.Nodes[0].Data["wsWebRTC"] = "true" }},
		{"media on command", func(d *document) { d.Scenario.Flow.Nodes[1].Data["wsWebRTC"] = true }},
		{"inline address", func(d *document) { d.Scenario.Flow.Nodes[0].Data["localIp"] = "127.0.0.1" }},
		{"inline key", func(d *document) { d.Scenario.Flow.Nodes[0].Data["tlsKeyFile"] = "/private/key" }},
		{"remote host", func(d *document) { d.Scenario.Flow.Nodes[0].Data["pbxHost"] = "private.example" }},
		{"client mode", func(d *document) { d.Scenario.Flow.Nodes[0].Data["register"] = true }},
		{"missing IP", func(d *document) {
			d.Scenario.Flow.Nodes[0].RunnerInputs = nil
			for i, v := range d.Inputs {
				if v.Role == "localIP" {
					d.Inputs = append(d.Inputs[:i], d.Inputs[i+1:]...)
					break
				}
			}
		}},
		{"WS listener with TLS", func(d *document) { d.Scenario.Flow.Nodes[0].Data["pbxTransport"] = "WS" }},
		{"SDES", func(d *document) { d.Scenario.Flow.Nodes[0].Data["srtp"] = true }},
		{"PBX auth", func(d *document) { d.Scenario.Flow.Nodes[0].Data["registerAuth"] = true }},
		{"client CA", func(d *document) {
			d.Scenario.Flow.Nodes[0].RunnerInputs = []string{"tlsCAFile"}
			d.Inputs = append(d.Inputs, input{1, "tlsCAFile", "TELEFLOW_NODE_1_TLS_CA_FILE", "path"})
		}},
		{"NAT override", func(d *document) {
			d.Scenario.Flow.Nodes[0].RunnerInputs = []string{"natBindIP"}
			d.Inputs = append(d.Inputs, input{1, "natBindIP", "TELEFLOW_NODE_1_NAT_BIND_IP", "value"})
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			payload := editServerBundle(t, raw, tc.edit)
			if _, err := Decode(bytes.NewReader(payload)); err == nil || strings.Contains(err.Error(), "private") {
				t.Fatalf("expected redacted decode failure, got %v", err)
			}
		})
	}
}

func TestWebSocketServerBundlePlainRTP(t *testing.T) {
	raw := serverBundle(t, templates.WSOutgoing, "WS", false)
	raw = editServerBundle(t, raw, func(d *document) {
		phone := d.Scenario.Flow.Nodes[0].Data
		phone["localPort"] = 9090
		phone["codecs"] = []string{"PCMA", "PCMU"}
	})
	bundle, err := Decode(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	flow, err := bundle.Resolve(func(key string) (string, bool) { return "127.0.0.1", true })
	if err != nil {
		t.Fatal(err)
	}
	g, err := compiler.ParseScenario(flow.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	if c := g.Instances["ws-phone"].Config; c.LocalPort != 9090 || strings.Join(c.Codecs, ",") != "PCMA,PCMU" {
		t.Fatal("lost handset port or RTP codec order")
	}
}

func TestWebSocketServerBundleRechecksBoundFlow(t *testing.T) {
	raw := serverBundle(t, templates.WSOutgoing, "WS", false)
	for _, tc := range []struct{ name, ip, number string }{
		{"all interfaces", "0.0.0.0", "200"},
		{"other loopback", "127.0.0.2", "200"},
		{"external", "192.0.2.9", "200"},
		{"other handset", "127.0.0.1", "201"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			payload := editServerBundle(t, raw, func(d *document) { d.Scenario.Flow.Nodes[1].Data["number"] = tc.number })
			bundle, err := Decode(bytes.NewReader(payload))
			if err != nil {
				t.Fatal(err)
			}
			if _, err := bundle.Resolve(func(name string) (string, bool) { return tc.ip, name == "TELEFLOW_NODE_1_LOCAL_IP" }); err == nil || strings.Contains(err.Error(), tc.ip) {
				t.Fatalf("expected redacted runner failure, got %v", err)
			}
		})
	}
}
