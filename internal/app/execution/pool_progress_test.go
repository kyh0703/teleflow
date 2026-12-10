package execution

import (
	"testing"

	"teleflow/internal/core/execution/ports"
)

func TestPoolProgressIsTaggedAndOnlySentToMonitoredRuns(t *testing.T) {
	runner := &testRunner{}
	service := NewService(runner)
	var received []map[string]any
	service.SetEventEmitter(emitFunc(func(name string, data map[string]any) {
		if name == ports.EventPoolLoad {
			received = append(received, data)
		}
	}))
	runner.start = func(id string) error {
		runner.emitter.Emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: "pool", Started: 1, Active: 1}})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	if _, err := service.RunMonitoredTest("lab", nil, "p95<=100", "desktop-123"); err != nil {
		t.Fatal(err)
	}
	if err := service.StartScenario("lab"); err != nil {
		t.Fatal(err)
	}
	if len(received) != 1 || received[0]["runId"] != "desktop-123" {
		t.Fatalf("unexpected progress routing: %+v", received)
	}
	if point, ok := received[0]["sample"].(ports.PoolLoadSample); !ok || point.PoolID != "pool" || point.Active != 1 {
		t.Fatalf("missing active sample: %+v", received[0])
	}
}
