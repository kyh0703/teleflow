package scenario

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
)

func TestCreateScenario(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "test.db")

	repo, err := NewRepository(dbPath)
	if err != nil {
		t.Fatalf("failed to create repository: %v", err)
	}
	defer repo.Close()

	scenario, err := repo.CreateScenario(context.Background(), "default", "Test Scenario")
	if err != nil {
		t.Fatalf("failed to create scenario: %v", err)
	}

	if scenario.ID == "" {
		t.Error("expected scenario ID to be set")
	}

	if scenario.Name != "Test Scenario" {
		t.Errorf("expected name 'Test Scenario', got '%s'", scenario.Name)
	}

	if scenario.ProjectID != "default" {
		t.Errorf("expected project_id 'default', got '%s'", scenario.ProjectID)
	}

	if scenario.FlowData != "{}" {
		t.Errorf("expected empty flow_data '{}', got '%s'", scenario.FlowData)
	}

	if scenario.CreatedAt.IsZero() {
		t.Error("expected created_at to be set")
	}

	if scenario.UpdatedAt.IsZero() {
		t.Error("expected updated_at to be set")
	}
}

func TestSaveAndLoadScenario(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "test.db")

	repo, err := NewRepository(dbPath)
	if err != nil {
		t.Fatalf("failed to create repository: %v", err)
	}
	defer repo.Close()

	scenario, err := repo.CreateScenario(context.Background(), "default", "Save Test")
	if err != nil {
		t.Fatalf("failed to create scenario: %v", err)
	}

	testFlowData := `{"nodes":[{"id":"1","type":"command"}],"edges":[]}`

	err = repo.SaveScenario(context.Background(), scenario.ID, testFlowData)
	if err != nil {
		t.Fatalf("failed to save scenario: %v", err)
	}

	loaded, err := repo.LoadScenario(context.Background(), scenario.ID)
	if err != nil {
		t.Fatalf("failed to load scenario: %v", err)
	}

	if loaded.FlowData != testFlowData {
		t.Errorf("expected flow_data '%s', got '%s'", testFlowData, loaded.FlowData)
	}

	if loaded.ID != scenario.ID {
		t.Errorf("expected ID '%s', got '%s'", scenario.ID, loaded.ID)
	}

	if loaded.Name != "Save Test" {
		t.Errorf("expected name 'Save Test', got '%s'", loaded.Name)
	}
}

func TestReplaceRegisterFlowUsesCompareAndSwap(t *testing.T) {
	repo, err := NewRepository(filepath.Join(t.TempDir(), "cas.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	ctx := context.Background()
	item, err := repo.CreateScenarioWithFlowData(ctx, "default", "Legacy", `{"nodes":[]}`)
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.ReplaceRegisterFlow(ctx, item.ID, item.FlowData, `{"nodes":[{"id":"p"}]}`); err != nil {
		t.Fatalf("ReplaceRegisterFlow() error = %v", err)
	}
	if err := repo.ReplaceRegisterFlow(ctx, item.ID, item.FlowData, `{}`); err == nil || err.Error() != "register_profile_changed" {
		t.Fatalf("stale ReplaceRegisterFlow() error = %v", err)
	}
}
func TestSaveScenarioNotFoundReturnsExplicitError(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "test.db")

	repo, err := NewRepository(dbPath)
	if err != nil {
		t.Fatalf("failed to create repository: %v", err)
	}
	defer repo.Close()

	err = repo.SaveScenario(context.Background(), "missing-scenario", `{"nodes":[],"edges":[]}`)
	if err == nil {
		t.Fatal("expected missing scenario save to fail")
	}

	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("expected error to wrap sql.ErrNoRows, got %v", err)
	}

	if !strings.Contains(err.Error(), `scenario "missing-scenario" not found`) {
		t.Fatalf("expected explicit scenario not found message, got %q", err.Error())
	}

	if strings.Contains(err.Error(), "sql: no rows in result set") {
		t.Fatalf("expected save error not to expose raw sql no-row message, got %q", err.Error())
	}
}

func TestListScenariosOrderedByUpdatedAt(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "test.db")

	repo, err := NewRepository(dbPath)
	if err != nil {
		t.Fatalf("failed to create repository: %v", err)
	}
	defer repo.Close()

	s1, err := repo.CreateScenario(context.Background(), "default", "Scenario 1")
	if err != nil {
		t.Fatalf("failed to create scenario 1: %v", err)
	}

	s2, err := repo.CreateScenario(context.Background(), "default", "Scenario 2")
	if err != nil {
		t.Fatalf("failed to create scenario 2: %v", err)
	}

	err = repo.SaveScenario(context.Background(), s1.ID, `{"updated":true}`)
	if err != nil {
		t.Fatalf("failed to update scenario 1: %v", err)
	}

	scenarios, err := repo.ListScenarios(context.Background(), "default")
	if err != nil {
		t.Fatalf("failed to list scenarios: %v", err)
	}

	if len(scenarios) != 2 {
		t.Fatalf("expected 2 scenarios, got %d", len(scenarios))
	}

	if scenarios[0].ID != s1.ID {
		t.Errorf("expected first scenario to be s1 (most recently updated), got %s", scenarios[0].ID)
	}

	if scenarios[1].ID != s2.ID {
		t.Errorf("expected second scenario to be s2, got %s", scenarios[1].ID)
	}
}

func TestDeleteScenario(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "test.db")

	repo, err := NewRepository(dbPath)
	if err != nil {
		t.Fatalf("failed to create repository: %v", err)
	}
	defer repo.Close()

	scenario, err := repo.CreateScenario(context.Background(), "default", "To Delete")
	if err != nil {
		t.Fatalf("failed to create scenario: %v", err)
	}

	err = repo.DeleteScenario(context.Background(), scenario.ID)
	if err != nil {
		t.Fatalf("failed to delete scenario: %v", err)
	}

	_, err = repo.LoadScenario(context.Background(), scenario.ID)
	if err != sql.ErrNoRows {
		t.Errorf("expected sql.ErrNoRows after delete, got %v", err)
	}
}

func TestRenameScenario(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "test.db")

	repo, err := NewRepository(dbPath)
	if err != nil {
		t.Fatalf("failed to create repository: %v", err)
	}
	defer repo.Close()

	scenario, err := repo.CreateScenario(context.Background(), "default", "Old Name")
	if err != nil {
		t.Fatalf("failed to create scenario: %v", err)
	}

	err = repo.RenameScenario(context.Background(), scenario.ID, "New Name")
	if err != nil {
		t.Fatalf("failed to rename scenario: %v", err)
	}

	loaded, err := repo.LoadScenario(context.Background(), scenario.ID)
	if err != nil {
		t.Fatalf("failed to load scenario: %v", err)
	}

	if loaded.Name != "New Name" {
		t.Errorf("expected name 'New Name', got '%s'", loaded.Name)
	}
}

func TestLoadScenarioNotFound(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "test.db")

	repo, err := NewRepository(dbPath)
	if err != nil {
		t.Fatalf("failed to create repository: %v", err)
	}
	defer repo.Close()

	_, err = repo.LoadScenario(context.Background(), "non-existent-id")
	if err != sql.ErrNoRows {
		t.Errorf("expected sql.ErrNoRows for non-existent ID, got %v", err)
	}
}

func TestDefaultProjectCreated(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "test.db")

	repo, err := NewRepository(dbPath)
	if err != nil {
		t.Fatalf("failed to create repository: %v", err)
	}
	defer repo.Close()

	var name string
	if err := repo.db.NewRaw("SELECT name FROM projects WHERE id = 'default'").Scan(context.Background(), &name); err != nil {
		t.Fatalf("failed to query default project: %v", err)
	}

	if name != "Default Project" {
		t.Errorf("expected default project name 'Default Project', got '%s'", name)
	}
}

func TestNewRepository_UsesWALJournalMode(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "test.db")

	repo, err := NewRepository(dbPath)
	if err != nil {
		t.Fatalf("failed to create repository: %v", err)
	}
	defer repo.Close()

	var journalMode string
	if err := repo.db.NewRaw("PRAGMA journal_mode").Scan(context.Background(), &journalMode); err != nil {
		t.Fatalf("failed to query journal_mode: %v", err)
	}

	if journalMode != "wal" {
		t.Fatalf("expected journal_mode wal, got %q", journalMode)
	}

	var synchronousMode int
	if err := repo.db.NewRaw("PRAGMA synchronous").Scan(context.Background(), &synchronousMode); err != nil {
		t.Fatalf("failed to query synchronous: %v", err)
	}

	if synchronousMode != 1 {
		t.Fatalf("expected synchronous NORMAL (1), got %d", synchronousMode)
	}

	var busyTimeout int
	if err := repo.db.NewRaw("PRAGMA busy_timeout").Scan(context.Background(), &busyTimeout); err != nil {
		t.Fatalf("failed to query busy_timeout: %v", err)
	}

	if busyTimeout != 5000 {
		t.Fatalf("expected busy_timeout 5000, got %d", busyTimeout)
	}
}

func TestSQLiteDSN_EscapesSpecialCharactersInPath(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "scenario?#db.db")

	dsn := sqliteDSN(dbPath)
	parsed, err := url.Parse(dsn)
	if err != nil {
		t.Fatalf("failed to parse dsn: %v", err)
	}

	if parsed.Scheme != "file" {
		t.Fatalf("expected file scheme, got %q", parsed.Scheme)
	}
	if parsed.Path != filepath.ToSlash(dbPath) {
		t.Fatalf("expected path %q, got %q", filepath.ToSlash(dbPath), parsed.Path)
	}

	query := parsed.Query()
	expected := map[string]string{
		"cache":         "shared",
		"mode":          "rwc",
		"_busy_timeout": "5000",
		"_foreign_keys": "1",
		"_journal_mode": "WAL",
		"_synchronous":  "NORMAL",
	}

	for key, value := range expected {
		if got := query.Get(key); got != value {
			t.Fatalf("expected query %s=%q, got %q", key, value, got)
		}
	}
}
