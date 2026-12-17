package cibundle

import (
	"bytes"
	"strings"
	"testing"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/scenario/domain"
)

func TestBundleSIPHeaders(t *testing.T) {
	const flow = `{"nodes":[{"id":"a","type":"trunk","data":{"pbxHost":"127.0.0.1","ani":"1000"}},{"id":"dial","type":"command","data":{"command":"MakeCall","number":"200","sipHeaders":[{"name":"X-Trace-ID","value":"case-a"},{"name":"X-Not-Enabled","value":"private-draft","enabled":false},{"name":"P-Asserted-Identity","value":"<sip:100@pbx.test>"}]}}],"edges":[{"source":"a","target":"dial"}]}`
	bundle, err := Export(domain.Scenario{ID: "caller", Name: "caller", FlowData: flow}, []string{"INVITE=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := bundle.Write(&buf); err != nil {
		t.Fatal(err)
	}
	body := buf.String()
	if strings.Contains(body, "private-draft") || strings.Contains(body, "X-Not-Enabled") {
		t.Fatal("disabled SIP field left the device")
	}
	imported, err := Decode(&buf)
	if err != nil {
		t.Fatal(err)
	}
	sc, err := imported.Resolve(nil)
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(sc.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	h := graph.Nodes["dial"].SIPHeaders
	if len(h) != 2 || h[0].Name != "X-Trace-ID" || h[0].Value != "case-a" || h[1].Name != "P-Asserted-Identity" || h[1].Value != "<sip:100@pbx.test>" {
		t.Fatalf("CI request changed: %+v", h)
	}
	for _, bad := range []string{strings.Replace(body, "X-Trace-ID", "Authorization", 1), strings.Replace(body, "case-a", `case-a\r\nContact: other`, 1), strings.Replace(body, `"case-a"`, `"case-a", "secret":"private"`, 1)} {
		if _, err := Decode(strings.NewReader(bad)); err == nil || strings.Contains(err.Error(), "case-a") {
			t.Fatalf("untrusted header accepted or leaked: %v", err)
		}
	}
}
