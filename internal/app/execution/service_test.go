package execution

import (
	"context"
	"testing"
	"time"

	executiondomain "teleflow/internal/core/execution/domain"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

type fakeScenarioRepository struct {
	scenario *scenariodomain.Scenario
	err      error
}

func (r *fakeScenarioRepository) LoadScenario(context.Context, string) (*scenariodomain.Scenario, error) {
	if r.err != nil {
		return nil, r.err
	}
	return r.scenario, nil
}

type fakeCompiledRunner struct {
	started *CompiledScenario
}

func (r *fakeCompiledRunner) StartCompiledScenario(_ context.Context, scenario CompiledScenario) error {
	copied := scenario
	r.started = &copied
	return nil
}

func (r *fakeCompiledRunner) StopScenario() error { return nil }

func (r *fakeCompiledRunner) IsRunning() bool { return r.started != nil }

func TestServiceStartScenarioLoadsAndStartsCompiledScenario(t *testing.T) {
	flowData := `{
		"nodes": [
			{"id":"phone-1","type":"phone","data":{"dn":"1001"}},
			{"id":"make-1","type":"command","data":{"command":"MakeCall","number":"1002"}},
			{"id":"orphan","type":"command","data":{"command":"Release"}}
		],
		"edges": [
			{"id":"edge-1","source":"phone-1","target":"make-1","sourceHandle":"","data":{}}
		]
	}`
	repo := &fakeScenarioRepository{
		scenario: &scenariodomain.Scenario{
			ID:        "scenario-1",
			ProjectID: "project-a",
			Name:      "Outbound smoke",
			FlowData:  flowData,
			UpdatedAt: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC),
		},
	}
	runner := &fakeCompiledRunner{}
	service := NewService(repo, runner)

	if err := service.StartScenario(context.Background(), "scenario-1"); err != nil {
		t.Fatalf("StartScenario() error = %v", err)
	}

	if runner.started == nil {
		t.Fatal("runtime was not started")
	}
	if runner.started.ID != "scenario-1" || runner.started.Name != "Outbound smoke" {
		t.Fatalf("compiled scenario metadata = %#v", runner.started)
	}
	if runner.started.ProjectID != "project-a" {
		t.Fatalf("compiled scenario project ID = %q", runner.started.ProjectID)
	}
	if !runner.started.UpdatedAt.Equal(repo.scenario.UpdatedAt) {
		t.Fatalf("compiled scenario updated at = %v, want %v", runner.started.UpdatedAt, repo.scenario.UpdatedAt)
	}
	if runner.started.Graph == nil {
		t.Fatal("compiled graph is nil")
	}
	if _, exists := runner.started.Graph.Nodes["orphan"]; exists {
		t.Fatal("unreachable orphan node should be filtered before runtime start")
	}
	makeNode := runner.started.Graph.Nodes["make-1"]
	if makeNode == nil {
		t.Fatal("compiled MakeCall node not found")
	}
	if makeNode.CommandName() != string(executiondomain.SIPCommandMakeCall) {
		t.Fatalf("command = %q, want %q", makeNode.CommandName(), executiondomain.SIPCommandMakeCall)
	}
	if makeNode.InstanceID != "phone-1" {
		t.Fatalf("instance ID = %q, want phone-1", makeNode.InstanceID)
	}
}

func TestServiceStartScenarioRejectsInvalidFlowDefinition(t *testing.T) {
	repo := &fakeScenarioRepository{
		scenario: &scenariodomain.Scenario{
			ID:       "scenario-1",
			Name:     "Broken",
			FlowData: "{",
		},
	}
	service := NewService(repo, &fakeCompiledRunner{})

	if err := service.StartScenario(context.Background(), "scenario-1"); err == nil {
		t.Fatal("expected invalid flow definition error")
	}
}
