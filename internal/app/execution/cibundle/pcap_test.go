package cibundle

import (
	"bytes"
	"testing"

	"teleflow/internal/app/pcapimport"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/scenario/domain"
)

func TestPCAPCancelSurvivesCIExport(t *testing.T) {
	replay, err := templates.BuildPCAPScenario("Cancelled", pcapimport.Call{FinalCode: 487, Steps: []pcapimport.Step{
		{Kind: pcapimport.Ring, Code: 180}, {Kind: pcapimport.Cancel, Caller: true, AtMS: 200},
	}}, true)
	if err != nil {
		t.Fatal(err)
	}
	b, err := Export(domain.Scenario{ID: "cancel", Name: replay.Name, FlowData: replay.FlowData}, []string{"CANCEL=200", "INVITE=487"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := b.Write(&buf); err != nil {
		t.Fatal(err)
	}
	imported, err := Decode(&buf)
	if err != nil {
		t.Fatal(err)
	}
	resolved, err := imported.Resolve(func(string) (string, bool) { return "", false })
	if err != nil {
		t.Fatal(err)
	}
	g, err := compiler.ParseScenario(resolved.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	var cancel, ringing, disconnected bool
	for _, n := range g.Nodes {
		switch {
		case n.Command == "Cancel":
			cancel = true
		case n.Event == "Alerted":
			ringing = n.Data["requireRinging"] == true
		case n.Event == "Disconnected":
			disconnected = n.Data["requireCancel"] == true
		}
	}
	if !cancel || !ringing || !disconnected {
		t.Fatalf("export changed cancellation checks: cancel=%t ringing=%t disconnected=%t", cancel, ringing, disconnected)
	}
}

func TestPCAPRejectionSurvivesCIExport(t *testing.T) {
	replay, err := templates.BuildPCAPScenario("Busy call", pcapimport.Call{Steps: []pcapimport.Step{{Kind: pcapimport.Reject, Code: 486}}}, false)
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := Export(domain.Scenario{ID: "busy", Name: replay.Name, FlowData: replay.FlowData}, []string{"INVITE=486"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err = bundle.Write(&buf); err != nil {
		t.Fatal(err)
	}
	decoded, err := Decode(&buf)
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
	for _, node := range graph.Nodes {
		if node.Event == "Disconnected" && node.ResponseCode == 486 {
			return
		}
	}
	t.Fatal("rejected call lost the expected 486 assertion")
}
