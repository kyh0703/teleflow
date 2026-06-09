package compiler

import (
	"testing"
	"time"

	"teleflow/internal/core/execution/domain"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

func TestParseScenarioBuildsTypedCommandAndEventSpecs(t *testing.T) {
	flowJSON := `{
		"nodes": [
			{"id":"phone-1","type":"phone","data":{"dn":"1001"}},
			{"id":"make-1","type":"command","data":{"command":"MakeCall","number":"1002","callId":"primary","timeout":1500}},
			{"id":"incoming-1","type":"event","data":{"event":"Incoming","number":"1001","matchMode":"caller_number","timeout":2500}}
		],
		"edges": [
			{"id":"edge-1","source":"phone-1","target":"make-1","sourceHandle":"","data":{}},
			{"id":"edge-2","source":"make-1","target":"incoming-1","sourceHandle":"","data":{}}
		]
	}`

	flowDefinition, err := scenariodomain.NewFlowDefinition(flowJSON)
	if err != nil {
		t.Fatalf("NewFlowDefinition() error = %v", err)
	}

	graph, err := ParseFlowDefinition(flowDefinition)
	if err != nil {
		t.Fatalf("ParseFlowDefinition() error = %v", err)
	}

	makeNode := graph.Nodes["make-1"]
	if makeNode == nil {
		t.Fatal("make node not found")
	}
	if makeNode.CommandSpec == nil {
		t.Fatal("command spec is nil")
	}
	if makeNode.CommandSpec.Name != domain.SIPCommandMakeCall {
		t.Fatalf("command spec name = %q", makeNode.CommandSpec.Name)
	}
	if makeNode.CommandSpec.CallID != "primary" {
		t.Fatalf("command spec call ID = %q", makeNode.CommandSpec.CallID)
	}
	if makeNode.CommandSpec.Timeout != 1500*time.Millisecond {
		t.Fatalf("command spec timeout = %v", makeNode.CommandSpec.Timeout)
	}
	if makeNode.CommandSpec.MakeCall == nil || makeNode.CommandSpec.MakeCall.Number != "1002" {
		t.Fatalf("make call spec = %#v", makeNode.CommandSpec.MakeCall)
	}

	incomingNode := graph.Nodes["incoming-1"]
	if incomingNode == nil {
		t.Fatal("incoming node not found")
	}
	if incomingNode.EventSpec == nil {
		t.Fatal("event spec is nil")
	}
	if incomingNode.EventSpec.Name != domain.SIPEventIncoming {
		t.Fatalf("event spec name = %q", incomingNode.EventSpec.Name)
	}
	if incomingNode.EventSpec.Timeout != 2500*time.Millisecond {
		t.Fatalf("event spec timeout = %v", incomingNode.EventSpec.Timeout)
	}
	if incomingNode.EventSpec.Incoming == nil || incomingNode.EventSpec.Incoming.Number != "1001" {
		t.Fatalf("incoming spec = %#v", incomingNode.EventSpec.Incoming)
	}
	if incomingNode.EventSpec.Incoming.MatchMode != "caller_number" {
		t.Fatalf("incoming match mode = %q", incomingNode.EventSpec.Incoming.MatchMode)
	}
}

func TestParseScenarioDoesNotPopulateLegacyGraphNodeFields(t *testing.T) {
	flowJSON := `{
		"nodes": [
			{"id":"phone-1","type":"phone","data":{"dn":"1001"}},
			{"id":"make-1","type":"command","data":{"command":"MakeCall","number":"1002","callId":"primary","timeout":1500}},
			{"id":"incoming-1","type":"event","data":{"event":"Incoming","number":"1001","timeout":2500}}
		],
		"edges": [
			{"id":"edge-1","source":"phone-1","target":"make-1","sourceHandle":"","data":{}},
			{"id":"edge-2","source":"make-1","target":"incoming-1","sourceHandle":"","data":{}}
		]
	}`

	flowDefinition, err := scenariodomain.NewFlowDefinition(flowJSON)
	if err != nil {
		t.Fatalf("NewFlowDefinition() error = %v", err)
	}

	graph, err := ParseFlowDefinition(flowDefinition)
	if err != nil {
		t.Fatalf("ParseFlowDefinition() error = %v", err)
	}

	makeNode := graph.Nodes["make-1"]
	if makeNode == nil {
		t.Fatal("make node not found")
	}
	if makeNode.Command != "" || makeNode.CallID != "" || makeNode.Number != "" || makeNode.Timeout != 0 || makeNode.Data != nil {
		t.Fatalf("command node should not carry legacy fields: %+v", makeNode)
	}

	incomingNode := graph.Nodes["incoming-1"]
	if incomingNode == nil {
		t.Fatal("incoming node not found")
	}
	if incomingNode.Event != "" || incomingNode.CallID != "" || incomingNode.IncomingNumber != "" || incomingNode.Timeout != 0 || incomingNode.Data != nil {
		t.Fatalf("event node should not carry legacy fields: %+v", incomingNode)
	}
}

func TestFilterRunnableFlowDefinitionReturnsFlowDefinition(t *testing.T) {
	flowDefinition, err := scenariodomain.NewFlowDefinition(`{
		"nodes": [
			{"id":"phone-1","type":"phone","data":{"dn":"1001"}},
			{"id":"make-1","type":"command","data":{"command":"MakeCall","number":"1002"}},
			{"id":"orphan","type":"command","data":{"command":"Release"}}
		],
		"edges": [
			{"id":"edge-1","source":"phone-1","target":"make-1","sourceHandle":"","data":{}}
		]
	}`)
	if err != nil {
		t.Fatalf("NewFlowDefinition() error = %v", err)
	}

	filtered, err := FilterRunnableFlowDefinition(flowDefinition)
	if err != nil {
		t.Fatalf("FilterRunnableFlowDefinition() error = %v", err)
	}

	graph, err := ParseFlowDefinition(filtered)
	if err != nil {
		t.Fatalf("ParseFlowDefinition() error = %v", err)
	}
	if _, exists := graph.Nodes["orphan"]; exists {
		t.Fatal("unreachable orphan node should be filtered")
	}
}
