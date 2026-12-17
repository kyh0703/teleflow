package compiler

import (
	"encoding/json"
	"strings"
	"testing"
)

func headerFlow(t *testing.T, command string, headers any, csv string) string {
	t.Helper()
	data := map[string]any{"command": command, "number": "600", "sipHeaders": headers}
	pool := map[string]any{"pbxHost": "127.0.0.1", "cps": 2, "maxCall": 4, "concurrencyCall": 2}
	if csv != "" {
		pool["valuesCsv"] = csv
	}
	flow, err := json.Marshal(FlowData{
		Nodes: []FlowNode{{ID: "pool", Type: "trunkPool", Data: pool}, {ID: "dial", Type: "command", Data: data}},
		Edges: []FlowEdge{{ID: "start", Source: "pool", Target: "dial"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	return string(flow)
}

func TestSIPHeadersKeepOrderAndExcludeDisabledRows(t *testing.T) {
	flow := headerFlow(t, "MakeCall", []any{
		map[string]any{"name": " Diversion ", "value": " <sip:1001@host>;reason=busy "},
		map[string]any{"name": "X-Draft", "value": "{{not_in_use}}", "enabled": false},
		map[string]any{"name": "Diversion", "value": "<sip:1002@host>"},
		map[string]any{"name": "X-Trace", "value": "{{CASE}}:서울", "enabled": true},
	}, "case\nA-1\nA-2\n")
	graph, err := ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	h := graph.Nodes["dial"].SIPHeaders
	if len(h) != 3 || h[0].Name != "Diversion" || h[0].Value != "<sip:1001@host>;reason=busy" || h[1].Value != "<sip:1002@host>" || h[2].Value != "{{CASE}}:서울" {
		t.Fatalf("wrong outbound fields: %+v", h)
	}
}

func TestSIPHeadersRejectUnsafeDataBeforeCalling(t *testing.T) {
	one := func(k, v string) []any { return []any{map[string]any{"name": k, "value": v}} }
	for _, name := range []string{"", "Via", "v", "l", "CONTENT-Length", "coNTact", "cSeq", "Route", "From", "X-TeleFlow-Correlation-ID", "X-Api-Key", "Proxy-Authorization", "X-Access-Token", "Refer-To", "Session-Expires", "X:Bad", "X Type", "X\nFake", strings.Repeat("a", 65)} {
		t.Run("name/"+name, func(t *testing.T) {
			if _, err := ParseScenario(headerFlow(t, "MakeCall", one(name, "private-value"), "")); err == nil || strings.Contains(err.Error(), "private-value") {
				t.Fatalf("name %q returned %v", name, err)
			}
		})
	}
	for _, tc := range []struct {
		name    string
		headers any
		csv     string
	}{
		{"invalid list", "private-value", ""},
		{"bad type", []any{map[string]any{"name": "X-Case", "value": "private-value", "enabled": "false"}}, ""},
		{"empty", one("X-Case", "  "), ""},
		{"line injection", one("X-Case", "private-value\r\nVia: 1"), ""},
		{"split", one("X-Case", "a\u2028b"), ""},
		{"tab", one("X-Case", "a\t"), ""},
		{"bearer", one("X-Case", "Bearer private-value"), ""},
		{"inline token", one("X-Case", "lab;token=private-value"), ""},
		{"CSV api key", one("X-Case", "{{row}}"), "row\napi_key=private-value\n"},
		{"uri", one("P-Asserted-Identity", "<sip:user:private-value@pbx.test>"), ""},
		{"UTF-8 size", one("X-Case", strings.Repeat("값", 342)), ""},
		{"missing CSV", one("X-Case", "{{row}}"), ""},
		{"unknown column", one("X-Case", "{{row}}"), "code\n001\n"},
		{"broken placeholder", one("X-Case", "{{row}}-}}"), "row\nok\n"},
		{"hidden column", one("X-Case", "{{PWD}}"), "pwd\nprivate-value\n"},
		{"key column", one("X-Case", "id-{{api_key}}"), "api_key\nprivate-value\n"},
		{"later row", one("X-Case", "{{row}}"), "row\nok\n\"private-value\nInjected: bad\"\n"},
		{"after expansion", one("X-Case", "{{row}}"), "row\nBearer private-value\n"},
		{"counted growth", one("X-Case", strings.Repeat("a", 1019)+"{{x}}"), "x\n99999+1\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ParseScenario(headerFlow(t, "MakeCall", tc.headers, tc.csv))
			if err == nil || !strings.Contains(err.Error(), "dial") || strings.Contains(err.Error(), "private-value") {
				t.Fatalf("unexpected header error: %v", err)
			}
		})
	}
	if _, err := ParseScenario(headerFlow(t, "Hold", one("X-Case", "test"), "")); err == nil {
		t.Fatal("accepted unsupported header target")
	}
}

func TestSIPHeaderLimits(t *testing.T) {
	for _, tc := range []struct {
		rows, size int
		valid      bool
	}{{32, 121, true}, {32, 122, false}, {33, 1, false}, {1, 1024, true}, {1, 1025, false}} {
		rows := make([]any, tc.rows)
		for i := range rows {
			rows[i] = map[string]any{"name": "X-A", "value": strings.Repeat("a", tc.size)}
		}
		if _, err := ParseScenario(headerFlow(t, "MakeCall", rows, "")); (err == nil) != tc.valid {
			t.Errorf("%d rows, %d bytes: %v", tc.rows, tc.size, err)
		}
	}
}
