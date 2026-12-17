package config

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func workspaceHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("AppData", home)
	t.Cleanup(func() { desktopWorkspace = nil })
	dir, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	return filepath.Join(dir, "teleflow")
}

func TestWorkspaceSelectionIsImmediateAndPersists(t *testing.T) {
	legacy := workspaceHome(t)
	scenario, err := ScenarioDBPath()
	if err != nil || scenario != filepath.Join(legacy, "scenarios.db") {
		t.Fatalf("legacy scenario path %q: %v", scenario, err)
	}
	if err := os.WriteFile(scenario, []byte("original customer"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	created, err := CreateWorkspace("서울 1층", true)
	if err != nil {
		t.Fatal(err)
	}
	customer := created.Workspaces[1]
	if created.ActiveID != "default" || created.NextID != "default" || customer.ID == customer.Name {
		t.Fatalf("creation changed selection or used the display name as a directory: %+v", created)
	}
	state, err := SelectWorkspace(customer.ID)
	if err != nil || state.ActiveID != customer.ID || state.NextID != customer.ID {
		t.Fatalf("wrong active selection %+v: %v", state, err)
	}
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	if logs, err := LogDBPath(); err != nil || logs != filepath.Join(legacy, "workspaces", customer.ID, "logs.db") || !ProductionWorkspace() {
		t.Fatalf("did not switch the running process: %q, %v", logs, err)
	}

	desktopWorkspace = nil
	if path, err := ScenarioDBPath(); err != nil || path != scenario {
		t.Fatalf("CLI followed the desktop selection: %q, %v", path, err)
	}
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	dir, err := WorkspaceDir()
	if err != nil || dir != filepath.Join(legacy, "workspaces", customer.ID) || !ProductionWorkspace() {
		t.Fatalf("wrong workspace on restart: %q, %v", dir, err)
	}
	for _, path := range []func() (string, error){ScenarioDBPath, LogDBPath} {
		file, err := path()
		if err != nil || filepath.Dir(file) != dir {
			t.Fatalf("database escaped workspace: %q, %v", file, err)
		}
		if _, err := os.Stat(file); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("existing data copied into new workspace: %q, %v", file, err)
		}
		if err := os.WriteFile(file, []byte("second customer"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := UpdateWorkspace(customer.ID, "Seoul Lab", false); err != nil || ProductionWorkspace() {
		t.Fatalf("could not update production guard: %v", err)
	}
	if path, err := WorkspaceDir(); err != nil || path != dir {
		t.Fatalf("rename moved a workspace: %q, %v", path, err)
	}
	if _, err := SelectWorkspace("default"); err != nil {
		t.Fatal(err)
	}
	desktopWorkspace = nil
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	path, err := ScenarioDBPath()
	if err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "original customer" {
		t.Fatalf("lost original scenario data: %q, %v", data, err)
	}
}

func TestProductionDatabaseFollowsSelectedFileNotCurrentWorkspace(t *testing.T) {
	root := workspaceHome(t)
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	s, err := CreateWorkspace("Customer", true)
	if err != nil {
		t.Fatal(err)
	}
	customer, _, err := WorkspaceDatabases(s.Workspaces[1].ID)
	if err != nil {
		t.Fatal(err)
	}
	legacy := filepath.Join(root, "scenarios.db")
	for _, path := range []string{customer, legacy} {
		if err := os.WriteFile(path, nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	alias := filepath.Join(root, "Workspaces", strings.ToUpper(s.Workspaces[1].ID), "scenarios.db")
	if _, err := os.Stat(alias); errors.Is(err, os.ErrNotExist) {
		if err := os.MkdirAll(filepath.Dir(alias), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.Link(customer, alias); err != nil {
			t.Fatal(err)
		}
	}
	for path, want := range map[string]bool{customer: true, alias: true, legacy: false} {
		if got, err := ProductionDatabase(path); err != nil || got != want {
			t.Fatalf("%s production=%v %v", path, got, err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "workspaces.json"), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := ProductionDatabase(customer); err == nil {
		t.Fatal("malformed workspace catalog accepted")
	}
}

func TestWorkspaceInvalidEditsLeaveSelectionIntact(t *testing.T) {
	workspaceHome(t)
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"", "  ", "..", "../customer", `customer\data`, "-arg", "A\nB", "A\u202eB", "$(echo test)", "A;B", "default", strings.Repeat("한", 49)} {
		if _, err := CreateWorkspace(name, false); err == nil {
			t.Errorf("accepted unsafe or duplicate name %q", name)
		}
	}
	state, err := CreateWorkspace("Field Lab", false)
	if err != nil {
		t.Fatal(err)
	}
	id := state.Workspaces[1].ID
	if _, err := SelectWorkspace(id); err != nil {
		t.Fatal(err)
	}
	if _, err := UpdateWorkspace(id, " DEFAULT ", true); err == nil {
		t.Fatal("renamed a customer to another workspace's name")
	}
	for _, id := range []string{"", "../default", "Field Lab", "845cd608-db75-402c-b54e-cae299a1c0fe"} {
		if _, err := SelectWorkspace(id); err == nil {
			t.Errorf("selected an unknown workspace %q", id)
		}
	}
	if state, err := GetWorkspaces(); err != nil || state.NextID != id || state.Workspaces[1].Name != "Field Lab" || state.Workspaces[1].Production {
		t.Fatalf("invalid edit changed selection: %+v, %v", state, err)
	}
}

func TestWorkspaceRejectsInvalidCatalogInsteadOfOpeningDefault(t *testing.T) {
	root := workspaceHome(t)
	if err := os.MkdirAll(root, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, data := range []string{
		`{`,
		`{"nextId":"missing","workspaces":[{"id":"default","name":"Main","production":false}]}`,
		`{"nextId":"../other","workspaces":[{"id":"default","name":"Main","production":false},{"id":"../other","name":"Other","production":true}]}`,
		`{"nextId":"default","workspaces":[{"id":"default","name":"Main","production":true},{"id":"default","name":"Other","production":false}]}`,
	} {
		if err := os.WriteFile(filepath.Join(root, "workspaces.json"), []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := InitializeWorkspace(); err == nil {
			t.Fatalf("opened invalid catalog: %s", data)
		}
	}
}

func TestWorkspaceRejectsSymlinkedCustomerStorage(t *testing.T) {
	root := workspaceHome(t)
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	state, err := CreateWorkspace("Customer", false)
	if err != nil {
		t.Fatal(err)
	}
	id := state.Workspaces[1].ID
	if _, err := SelectWorkspace(id); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, "workspaces", id)
	if err := os.Remove(dir); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(root, dir); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	desktopWorkspace = nil
	if err := InitializeWorkspace(); err == nil {
		t.Fatal("linked a customer to the default workspace")
	}
}
