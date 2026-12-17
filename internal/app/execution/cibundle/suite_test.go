package cibundle

import (
	"bytes"
	"strings"
	"testing"

	"teleflow/internal/app/pcapimport"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/scenario/domain"
)

func TestLocalOnlyBundleRejectsExternalEndpointAfterExport(t *testing.T) {
	replay, err := templates.BuildPCAPScenario("Busy call", pcapimport.Call{Steps: []pcapimport.Step{{Kind: pcapimport.Reject, Code: 486}}}, false)
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := exportScenario(domain.Scenario{ID: "busy", Name: replay.Name, FlowData: replay.FlowData}, []string{"INVITE=486"}, "", true)
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := bundle.Write(&buf); err != nil {
		t.Fatal(err)
	}
	decoded, err := Decode(&buf)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := decoded.Resolve(nil); err != nil {
		t.Fatalf("loopback call should still resolve: %v", err)
	}
	decoded.scenario.Flow.Nodes = append(decoded.scenario.Flow.Nodes, portableNode{
		ID: "external", Type: "sipInstance", Data: map[string]any{"dn": "300", "pbxHost": "pbx.example.test"},
	})
	if _, err := decoded.Resolve(nil); err == nil || !strings.Contains(err.Error(), "local-only") {
		t.Fatalf("external endpoint bypassed portable local-only restriction: %v", err)
	}
}
