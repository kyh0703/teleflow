package scenario

import (
	"errors"
	"path/filepath"
	"testing"

	"teleflow/internal/core/scenario/domain"
)

func TestInstallScenarioPackOncePreservesEditsAndDeletions(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "scenario.db")
	repo, err := NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = repo.Close() })
	other, err := repo.CreateScenarioWithFlowData(ctx, "default", "My workspace", `{"custom":true}`)
	if err != nil {
		t.Fatal(err)
	}
	plan := func() ([]domain.Scenario, error) {
		return []domain.Scenario{
			{ID: "built-in-a", ProjectID: "default", Name: "Built-in A", FlowData: `{"nodes":[]}`},
			{ID: "built-in-b", ProjectID: "default", Name: "Built-in B", FlowData: `{"nodes":[]}`},
		}, nil
	}
	if err := repo.InstallScenarioPack(ctx, "local-v1", plan); err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveScenario(ctx, "built-in-a", `{"edited":true}`); err != nil {
		t.Fatal(err)
	}
	if err := repo.DeleteScenario(ctx, "built-in-b"); err != nil {
		t.Fatal(err)
	}
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if err := reopened.InstallScenarioPack(ctx, "local-v1", func() ([]domain.Scenario, error) { return nil, errors.New("installed assets must not be rebuilt") }); err != nil {
		t.Fatal(err)
	}
	rows, err := reopened.ListScenarios(ctx, "default")
	if err != nil || len(rows) != 2 {
		t.Fatalf("expected only the edited scenario and the existing user scenario after restart: %v %v", rows, err)
	}
	for id, expected := range map[string]string{"built-in-a": `{"edited":true}`, other.ID: `{"custom":true}`} {
		item, err := reopened.LoadScenario(ctx, id)
		if err != nil || item.FlowData != expected {
			t.Fatalf("existing scenario %q was changed: %+v %v", id, item, err)
		}
	}
}

func TestInstallScenarioPackRollsBackAndCanRetry(t *testing.T) {
	ctx := t.Context()
	repo, err := NewRepository(filepath.Join(t.TempDir(), "scenario.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	plan := func(project string) func() ([]domain.Scenario, error) {
		return func() ([]domain.Scenario, error) {
			return []domain.Scenario{
				{ID: "before-error", ProjectID: "default", Name: "before", FlowData: `{}`},
				{ID: "last", ProjectID: project, Name: "last", FlowData: `{}`},
			}, nil
		}
	}
	if err := repo.InstallScenarioPack(ctx, "atomic-v1", plan("missing-project")); err == nil {
		t.Fatal("expected install to fail for a missing project")
	}
	if rows, err := repo.ListScenarios(ctx, "default"); err != nil || len(rows) != 0 {
		t.Fatalf("partial rows escaped a failed installation: %v %v", rows, err)
	}
	if err := repo.InstallScenarioPack(ctx, "atomic-v1", plan("default")); err != nil {
		t.Fatal(err)
	}
	if rows, err := repo.ListScenarios(ctx, "default"); err != nil || len(rows) != 2 {
		t.Fatalf("retry did not install both scenarios: %v %v", rows, err)
	}
}
