package runlog

import "testing"

func TestFromPayloadDescribesEngineEvents(t *testing.T) {
	cases := []struct {
		name    string
		data    map[string]any
		message string
		level   string
	}{
		{"scenario:started", map[string]any{}, "Scenario started", "info"},
		{"scenario:completed", map[string]any{}, "Scenario completed", "info"},
		{"scenario:failed", map[string]any{"error": "dial timeout"}, "Scenario failed: dial timeout", "error"},
		{"scenario:stopped", map[string]any{}, "Scenario stopped", "info"},
		{"scenario:node-state", map[string]any{"nodeId": "dial-1", "previousState": "running", "newState": "completed"}, "Node dial-1: running → completed", "info"},
		{"scenario:instance-state", map[string]any{"instanceId": "i-1", "instanceLabel": "Caller · 100", "phase": "call", "previousState": "idle", "newState": "active"}, "Caller · 100 call: idle → active", "info"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e, ok := FromPayload("run-1", tc.name, tc.data)
			if !ok {
				t.Fatal("event not stored")
			}
			if e.Message != tc.message || e.Level != tc.level || e.Source != "engine" {
				t.Fatalf("got message=%q level=%q source=%q", e.Message, e.Level, e.Source)
			}
		})
	}
}

func TestFromPayloadKeepsExplicitMessageAndSource(t *testing.T) {
	e, _ := FromPayload("run-1", "scenario:action-log", map[string]any{"message": "MakeCall to 200", "source": "library"})
	if e.Message != "MakeCall to 200" || e.Source != "library" || e.Kind != "library" {
		t.Fatalf("got %+v", e.Event)
	}
	e, _ = FromPayload("run-1", "scenario:action-log", map[string]any{"message": "x"})
	if e.Source != "action" {
		t.Fatalf("action default source = %q", e.Source)
	}
}
