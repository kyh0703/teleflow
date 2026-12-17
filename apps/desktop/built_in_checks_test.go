package main

import (
	"database/sql"
	"errors"
	"path/filepath"
	"testing"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/core/scenario/domain"
)

func TestInstallBuiltInChecksAddsOnlyNewCallsToExistingWorkspace(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "scenario.db")
	repo, err := scenariosqlite.NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	const edited = `{"edited":true}`
	if err := repo.InstallScenarioPack(ctx, "local-sip-checks-v1", func() ([]domain.Scenario, error) {
		return []domain.Scenario{
			{ID: "builtin-check-call-audio", ProjectID: "default", Name: "My edited call", FlowData: edited},
		}, nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := installBuiltInChecks(ctx, repo, path); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"builtin-check-direct-call", "builtin-check-ringing"} {
		if _, err := repo.LoadScenario(ctx, id); err != nil {
			t.Fatalf("new call %q missing after upgrade: %v", id, err)
		}
	}
	if err := repo.DeleteScenario(ctx, "builtin-check-ringing"); err != nil {
		t.Fatal(err)
	}
	if err := installBuiltInChecks(ctx, repo, path); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"builtin-check-dtmf-rtp", "builtin-check-ringing"} {
		if _, err := repo.LoadScenario(ctx, id); !errors.Is(err, sql.ErrNoRows) {
			t.Errorf("expected %s to stay deleted, got %v", id, err)
		}
	}
	call, err := repo.LoadScenario(ctx, "builtin-check-call-audio")
	if err != nil || call.Name != "My edited call" || call.FlowData != edited {
		t.Fatalf("upgrade changed an edited call: %+v, %v", call, err)
	}
}
