package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRegisterOverlayProfileDBPathStaysInsideWorkspace(t *testing.T) {
	root := workspaceHome(t)
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	path, err := RegisterProfileDBPath()
	if err != nil || path != filepath.Join(root, "register-profiles.db") {
		t.Fatalf("default workspace path = %q, %v", path, err)
	}
	state, err := CreateWorkspace("Customer", false)
	if err != nil {
		t.Fatal(err)
	}
	customer := state.Workspaces[1].ID
	scenarios, _, err := WorkspaceDatabases(customer)
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(root, "workspaces", customer, "register-profiles.db")
	if next, err := RegisterProfileDBPathFor(scenarios); err != nil || next != want {
		t.Fatalf("path beside the next workspace scenarios = %q, %v; want %q", next, err, want)
	}
	if current, err := RegisterProfileDBPath(); err != nil || current != path {
		t.Fatalf("active workspace path moved before selection: %q, %v", current, err)
	}
	if _, err := SelectWorkspace(customer); err != nil {
		t.Fatal(err)
	}
	if selected, err := RegisterProfileDBPath(); err != nil || selected != want {
		t.Fatalf("selected workspace path = %q, %v; want %q", selected, err, want)
	}
}

func TestRegisterOverlayProfileDBPathRejectsNonRegularFile(t *testing.T) {
	root := workspaceHome(t)
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(root, "register-profiles.db"), 0o700); err != nil {
		t.Fatal(err)
	}
	if path, err := RegisterProfileDBPath(); err == nil {
		t.Fatalf("directory accepted as database file: %q", path)
	}
	if path, err := RegisterProfileDBPathFor(filepath.Join(root, "scenarios.db")); err == nil {
		t.Fatalf("directory accepted beside scenarios: %q", path)
	}
}
