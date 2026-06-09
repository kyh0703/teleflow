package domain

import "testing"

func TestNewFlowDefinitionValidatesJSON(t *testing.T) {
	flow, err := NewFlowDefinition(`{"nodes":[],"edges":[]}`)
	if err != nil {
		t.Fatalf("NewFlowDefinition() error = %v", err)
	}
	if flow.String() != `{"nodes":[],"edges":[]}` {
		t.Fatalf("flow string = %q", flow.String())
	}
}

func TestNewFlowDefinitionDefaultsEmptyPayload(t *testing.T) {
	flow, err := NewFlowDefinition(" ")
	if err != nil {
		t.Fatalf("NewFlowDefinition() error = %v", err)
	}
	if flow.String() != "{}" {
		t.Fatalf("flow string = %q, want {}", flow.String())
	}
}

func TestNewFlowDefinitionRejectsInvalidJSON(t *testing.T) {
	if _, err := NewFlowDefinition("{"); err == nil {
		t.Fatal("expected invalid JSON error")
	}
}
