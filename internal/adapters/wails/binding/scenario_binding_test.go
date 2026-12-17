package binding

import (
	"path/filepath"
	"testing"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	appscenario "teleflow/internal/app/scenario"
)

func TestScenarioBindingRejectsMalformedFlowWithoutOverwritingSavedFlow(t *testing.T) {
	path := filepath.Join(t.TempDir(), "scenario.db")
	repo, err := scenariosqlite.NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = repo.Close() })

	created, err := appscenario.NewService(repo, appscenario.DefaultProjectID).CreateScenario(t.Context(), "Saved flow")
	if err != nil {
		t.Fatal(err)
	}
	binding := NewScenarioBinding(appscenario.NewService(repo, appscenario.DefaultProjectID))
	if err := binding.SaveScenario(created.ID, `{"nodes":[],"edges":[]}`); err != nil {
		t.Fatalf("saving valid flow: %v", err)
	}

	if err := binding.SaveScenario(created.ID, `{"nodes":`); err == nil {
		t.Fatal("malformed flow data was accepted")
	}

	loaded, err := repo.LoadScenario(t.Context(), created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.FlowData != `{"nodes":[],"edges":[]}` {
		t.Fatalf("stored flow data changed after rejected save: %q", loaded.FlowData)
	}
}
