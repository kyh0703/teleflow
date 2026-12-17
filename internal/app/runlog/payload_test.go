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
		{"scenario:pbx-monitor", map[string]any{"instanceId": "4000", "host": "pbx.test", "port": 5060, "code": 0, "failures": 3, "limit": 3, "status": "failed"}, "4000 · OPTIONS pbx.test:5060 · failed · no response · 3/3", "warning"},
		{"scenario:pbx-monitor", map[string]any{"instanceId": "4000", "host": "pbx.test", "port": 5060, "code": 200, "rttMs": int64(11), "limit": 3, "status": "recovered"}, "4000 · OPTIONS pbx.test:5060 · recovered · SIP 200 · 11 ms · 0/3", "info"},
		{"scenario:registrar", map[string]any{"instanceId": "4000", "role": "secondary", "host": "192.0.2.1", "port": 5060, "active": true, "status": "registered", "reason": "failover"}, "4000 · secondary 192.0.2.1:5060 · registered · active · failover", "info"},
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
