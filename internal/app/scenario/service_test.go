package scenario

import (
	"context"
	"testing"

	"teleflow/internal/core/scenario/domain"
)

type fakeRepository struct {
	createdProjectID string
	createdName      string
	savedFlowData    string
	listProjectID    string
	scenario         *domain.Scenario
	list             []domain.ScenarioListItem
}

func (r *fakeRepository) CreateScenario(_ context.Context, projectID, name string) (*domain.Scenario, error) {
	r.createdProjectID = projectID
	r.createdName = name
	return r.scenario, nil
}

func (r *fakeRepository) SaveScenario(_ context.Context, _ string, flowData string) error {
	r.savedFlowData = flowData
	return nil
}

func (r *fakeRepository) LoadScenario(context.Context, string) (*domain.Scenario, error) {
	return r.scenario, nil
}

func (r *fakeRepository) ListScenarios(_ context.Context, projectID string) ([]domain.ScenarioListItem, error) {
	r.listProjectID = projectID
	return r.list, nil
}

func (r *fakeRepository) DeleteScenario(context.Context, string) error { return nil }

func (r *fakeRepository) RenameScenario(context.Context, string, string) error { return nil }

func (r *fakeRepository) Close() error { return nil }

func TestServiceUsesConfiguredProjectForCreateAndList(t *testing.T) {
	repo := &fakeRepository{
		scenario: &domain.Scenario{ID: "scenario-1", ProjectID: "project-a", Name: "Smoke"},
		list:     []domain.ScenarioListItem{{ID: "scenario-1", ProjectID: "project-a", Name: "Smoke"}},
	}
	service := NewService(repo, "project-a")

	if _, err := service.CreateScenario(context.Background(), "Smoke"); err != nil {
		t.Fatalf("CreateScenario() error = %v", err)
	}
	if repo.createdProjectID != "project-a" {
		t.Fatalf("created project ID = %q, want project-a", repo.createdProjectID)
	}
	if repo.createdName != "Smoke" {
		t.Fatalf("created name = %q, want Smoke", repo.createdName)
	}

	if _, err := service.ListScenarios(context.Background()); err != nil {
		t.Fatalf("ListScenarios() error = %v", err)
	}
	if repo.listProjectID != "project-a" {
		t.Fatalf("list project ID = %q, want project-a", repo.listProjectID)
	}
}

func TestServiceSaveScenarioValidatesFlowDefinition(t *testing.T) {
	repo := &fakeRepository{}
	service := NewService(repo, "project-a")

	if err := service.SaveScenario(context.Background(), "scenario-1", `{"nodes":[],"edges":[]}`); err != nil {
		t.Fatalf("SaveScenario() error = %v", err)
	}
	if repo.savedFlowData != `{"nodes":[],"edges":[]}` {
		t.Fatalf("saved flow data = %q", repo.savedFlowData)
	}

	if err := service.SaveScenario(context.Background(), "scenario-1", "{"); err == nil {
		t.Fatal("expected invalid flow definition error")
	}
}
func TestServiceSaveScenarioRejectsInlineRegisterCredentials(t *testing.T) {
	repo := &fakeRepository{}
	service := NewService(repo, "project-a")
	err := service.SaveScenario(context.Background(), "scenario-1", `{"nodes":[{"id":"p","type":"phone","data":{"registerAuth":true,"authId":"","authPassword":"secret"}}]}`)
	if err == nil || err.Error() != "inline_register_auth_not_allowed" {
		t.Fatalf("SaveScenario() error = %v", err)
	}
	if repo.savedFlowData != "" {
		t.Fatalf("saved flow despite inline credentials: %s", repo.savedFlowData)
	}
}

func TestRegisterOverlaySaveScenarioRejectsInlinePoolCredentials(t *testing.T) {
	for name, flow := range map[string]string{
		"shared password": `{"nodes":[{"id":"pool","type":"phonePool","data":{"registerAuth":true,"startDn":"1000","endDn":"1099","authPassword":"secret"}}]}`,
		"empty password":  `{"nodes":[{"id":"pool","type":"phonePool","data":{"registerAuth":true,"startDn":"1000","endDn":"1099","authPassword":""}}]}`,
		"dn accounts":     `{"nodes":[{"id":"pool","type":"startPool","data":{"registerAuth":true,"startDn":"1000","endDn":"1000","dnAccounts":[{"dn":"1000","authId":"alice","password":"secret"}]}}]}`,
	} {
		repo := &fakeRepository{}
		err := NewService(repo, "project-a").SaveScenario(context.Background(), "scenario-1", flow)
		if err == nil || err.Error() != "inline_register_auth_not_allowed" {
			t.Fatalf("%s: SaveScenario() error = %v", name, err)
		}
		if repo.savedFlowData != "" {
			t.Fatalf("%s: saved flow despite inline pool credentials: %s", name, repo.savedFlowData)
		}
	}
	const registered = `{"nodes":[{"id":"pool","type":"phonePool","data":{"register":true,"registerAuth":true,"startDn":"1000","endDn":"1099","registerCps":20}}]}`
	repo := &fakeRepository{}
	if err := NewService(repo, "project-a").SaveScenario(context.Background(), "scenario-1", registered); err != nil || repo.savedFlowData != registered {
		t.Fatalf("pool without inline credentials: saved %q, %v", repo.savedFlowData, err)
	}
}
