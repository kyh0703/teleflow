package compiler

import (
	"strings"
	"testing"
)

func TestEditorBypassesDisabledSteps(t *testing.T) {
	const flow = `{"nodes":[{"id":"p","type":"trunk","data":{"editorNote":"private memo","editorPinned":true}},{"id":"a","type":"event","data":{"event":"Timeout","timeout":10}},{"id":"b","type":"command","data":{"command":"MakeCall","disabled":true,"number":"999"}},{"id":"c","type":"event","data":{"event":"Connected","disabled":true}},{"id":"d","type":"event","data":{"event":"Timeout","timeout":20}}],"edges":[{"id":"0","source":"p","target":"a"},{"id":"1","source":"a","target":"b","sourceHandle":"failure"},{"id":"2","source":"b","target":"c"},{"id":"3","source":"c","target":"d"}]}`
	filtered, err := FilterRunnableFlowData(flow)
	if err != nil || strings.Contains(filtered, "private memo") || strings.Contains(filtered, "999") {
		t.Fatalf("unexpected executable graph: %s %v", filtered, err)
	}
	for _, payload := range []string{filtered, flow} {
		graph, err := ParseScenario(payload)
		if err != nil {
			t.Fatal(err)
		}
		if graph.Nodes["b"] != nil || graph.Nodes["c"] != nil || graph.Nodes["a"].FailureNext != graph.Nodes["d"] || graph.Nodes["d"] == nil || graph.Nodes["a"].SuccessNext != nil {
			t.Fatal("skipped an active step or lost failure routing")
		}
	}
	for _, bad := range []string{strings.Replace(flow, `"editorPinned":true`, `"disabled":true`, 1), strings.Replace(flow, `"source":"b"`, `"source":"b","sourceHandle":"failure"`, 1), strings.Replace(flow, `"target":"d"`, `"target":"b"`, 1)} {
		if _, err := FilterRunnableFlowData(bad); err == nil {
			t.Fatal("unsafe bypass accepted")
		}
	}
}
