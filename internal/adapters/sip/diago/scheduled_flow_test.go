package diago

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"teleflow/internal/core/execution/ports"
	"testing"
)

func TestScheduledFlowRejectsChangedDestinationBeforeStart(t *testing.T) {
	engine, repo, events := newTestEngine(t, 19000)
	const flow = `{"nodes":[{"id":"a","type":"phone","data":{"dn":"123","pbxHost":"127.0.0.1","pbxPort":"15060","register":true}}],"edges":[]}`
	ctx := t.Context()
	saved, err := repo.CreateScenarioWithFlowData(ctx, "default", "scheduled line", flow)
	if err != nil {
		t.Fatal(err)
	}
	guarded := ports.WithApprovedFlow(ctx, fmt.Sprintf("%x", sha256.Sum256([]byte(flow))))
	if _, _, _, err := engine.executionGraph(guarded, saved.ID, nil); err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveScenario(ctx, saved.ID, `{"nodes":[],"edges":[]}`); err != nil {
		t.Fatal(err)
	}
	engine.SetContext(guarded)
	if err := engine.StartScenario(saved.ID); !errors.Is(err, ports.ErrScheduledFlowChanged) {
		t.Fatalf("changed flow not rejected: %v", err)
	}
	if engine.IsRunning() || len(events.GetEventsByName("scenario:started")) > 0 {
		t.Fatal("changed scenario ran")
	}
}
