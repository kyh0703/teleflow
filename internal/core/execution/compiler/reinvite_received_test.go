package compiler

import (
	"strings"
	"testing"
	"time"
)

func TestReInviteReceivedGraph(t *testing.T) {
	const flow = `{"nodes":[
		{"id":"t","type":"trunk","data":{"register":false}},
		{"id":"in","type":"event","data":{"event":"Incoming","callId":"line"}},
		{"id":"answer","type":"command","data":{"command":"Answer","callId":"line"}},
		{"id":"wait","type":"event","data":{"event":"ReInviteReceived","callId":"line","timeout":1250}},
		{"id":"end","type":"command","data":{"command":"Release","callId":"line"}}
	],"edges":[{"source":"t","target":"in"},{"source":"in","target":"answer"},{"source":"answer","target":"wait"},{"source":"wait","sourceHandle":"failure","target":"end"}]}`
	graph, err := ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	wait := graph.Nodes["answer"].SuccessNext
	if wait.Event != "ReInviteReceived" || wait.CallID != "line" || wait.Timeout != 1250*time.Millisecond || wait.FailureNext != graph.Nodes["end"] {
		t.Fatalf("wrong wait or failure path: %+v", wait)
	}
	malformed := strings.Replace(flow, `"ReInviteReceived","callId":"line"`, `"ReInviteReceived","callId":2`, 1)
	if _, err := ParseScenario(malformed); err == nil || !strings.Contains(err.Error(), "callId") {
		t.Fatalf("non-string callId must not fall back to the default call: %v", err)
	}
	for _, invalid := range []string{`0`, `-1`, `1.5`, `"1000"`, `null`, `1e20`} {
		if _, err := ParseScenario(strings.Replace(flow, "1250", invalid, 1)); err == nil || !strings.Contains(err.Error(), "timeout") {
			t.Fatalf("timeout %s: got %v", invalid, err)
		}
	}
}
