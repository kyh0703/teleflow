package main

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	registerprofilesqlite "teleflow/internal/adapters/sqlite/registerprofile"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/adapters/wails/eventemitter"
	"teleflow/internal/app/registerprofile"
	appscenario "teleflow/internal/app/scenario"
	"teleflow/internal/config"
)

func newRegisterProfileApp(t *testing.T, workspaceID string) *App {
	t.Helper()
	store, err := registerprofilesqlite.NewRepository(filepath.Join(t.TempDir(), "register-profiles.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := store.Close(); err != nil {
			t.Error(err)
		}
	})
	return &App{registerProfiles: registerprofile.New(store, newMemoryRegisterKeys(), emptyRegisterLegacy{}, func() (string, error) { return workspaceID, nil })}
}

func requireRegisterSelection(t *testing.T, app *App, workspaceID, want string) {
	t.Helper()
	selection, err := app.GetRegisterSelection(workspaceID)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(selection)
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) != want {
		t.Fatalf("register selection = %s, want %s", encoded, want)
	}
}

func TestRegisterOverlayDesktopSelectionUsesActiveWorkspace(t *testing.T) {
	active := "workspace-a"
	app := newRegisterProfileApp(t, active)
	requireRegisterSelection(t, app, active, `{"defaultProfileId":"","pins":{}}`)
	profile, err := app.SaveRegisterProfile(active, registerprofile.Input{
		Name: "Lab", Accounts: []registerprofile.AccountInput{{DN: "0200", Password: "alice-secret"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := app.SetRegisterDefault(active, profile.ID); err != nil {
		t.Fatal(err)
	}
	if err := app.PinRegisterProfile(active, "scenario-1", profile.ID); err != nil {
		t.Fatal(err)
	}
	requireRegisterSelection(t, app, active, `{"defaultProfileId":"`+profile.ID+`","pins":{"scenario-1":"`+profile.ID+`"}}`)

	if _, err := app.GetRegisterSelection("workspace-b"); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("inactive workspace selection was read: %v", err)
	}
	if err := app.SetRegisterDefault("workspace-b", profile.ID); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("inactive workspace default was set: %v", err)
	}
	if err := app.PinRegisterProfile("workspace-b", "scenario-1", ""); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("inactive workspace pin was cleared: %v", err)
	}

	if err := app.PinRegisterProfile(active, "scenario-1", ""); err != nil {
		t.Fatal(err)
	}
	requireRegisterSelection(t, app, active, `{"defaultProfileId":"`+profile.ID+`","pins":{}}`)
	if err := app.DeleteRegisterProfile(active, profile.ID, profile.Revision); err != nil {
		t.Fatal(err)
	}
	requireRegisterSelection(t, app, active, `{"defaultProfileId":"","pins":{}}`)
}

func TestRegisterOverlayDesktopPinsMigratedScenario(t *testing.T) {
	const launchKey = "TELEFLOW_REGISTER_MIGRATION_PIN_TEST"
	if os.Getenv(launchKey) == "" {
		home := t.TempDir()
		executable, err := os.Executable()
		if err != nil {
			t.Fatal(err)
		}
		cmd := exec.CommandContext(t.Context(), executable, "-test.run=^TestRegisterOverlayDesktopPinsMigratedScenario$")
		cmd.Env = append(os.Environ(), launchKey+"=child", "HOME="+home, "XDG_CONFIG_HOME="+home, "AppData="+home)
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("isolated workspace run: %v\n%s", err, output)
		}
		return
	}
	if err := config.InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	workspaces, err := config.GetWorkspaces()
	if err != nil {
		t.Fatal(err)
	}
	active := workspaces.ActiveID
	dbPath, err := config.ScenarioDBPath()
	if err != nil {
		t.Fatal(err)
	}
	logPath, err := config.LogDBPath()
	if err != nil {
		t.Fatal(err)
	}
	scenarios, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	var scenarioIDs []string
	for _, account := range []struct{ name, dn, authID string }{{"Desk A", "0200", "alice"}, {"Desk B", "0300", "bob"}} {
		scenario, err := scenarios.CreateScenario(t.Context(), appscenario.DefaultProjectID, account.name)
		if err != nil {
			t.Fatal(err)
		}
		flow := `{"nodes":[{"id":"phone","type":"phone","data":{"dn":"` + account.dn + `","register":true,"registerAuth":true,"authId":"` +
			account.authID + `","authPassword":"legacy-secret"}}],"edges":[]}`
		if err := scenarios.SaveScenario(t.Context(), scenario.ID, flow); err != nil {
			t.Fatal(err)
		}
		scenarioIDs = append(scenarioIDs, scenario.ID)
	}
	if err := scenarios.Close(); err != nil {
		t.Fatal(err)
	}

	keys := newMemoryRegisterKeys()
	open := func() *App {
		t.Helper()
		app, err := openWorkspaceWithRegisterKeys(dbPath, logPath, &eventemitter.Recordings{}, keys, emptyRegisterLegacy{})
		if err != nil {
			t.Fatal(err)
		}
		return app
	}
	app := open()
	for _, id := range scenarioIDs {
		if _, err := app.scenarioBinding.LoadScenario(id); err != nil {
			t.Fatal(err)
		}
	}
	if err := app.closeWorkspace(); err != nil {
		t.Fatal(err)
	}

	app = open()
	t.Cleanup(func() {
		if err := app.closeWorkspace(); err != nil {
			t.Error(err)
		}
	})
	profiles, err := app.ListRegisterProfiles(active)
	if err != nil {
		t.Fatal(err)
	}
	profileIDs := make(map[string]string, len(profiles))
	for _, profile := range profiles {
		profileIDs[profile.Name] = profile.ID
	}
	selection, err := app.GetRegisterSelection(active)
	if err != nil {
		t.Fatal(err)
	}
	if len(profiles) != 2 || len(selection.Pins) != 2 ||
		selection.Pins[scenarioIDs[0]] == "" || selection.Pins[scenarioIDs[0]] != profileIDs["Desk A · REGISTER"] ||
		selection.Pins[scenarioIDs[1]] == "" || selection.Pins[scenarioIDs[1]] != profileIDs["Desk B · REGISTER"] {
		t.Fatalf("migrated scenarios are not pinned to their own profiles after a restart: pins=%v profiles=%v", selection.Pins, profileIDs)
	}

	if err := app.scenarioBinding.DeleteScenario(scenarioIDs[0]); err != nil {
		t.Fatal(err)
	}
	selection, err = app.GetRegisterSelection(active)
	if err != nil {
		t.Fatal(err)
	}
	if len(selection.Pins) != 1 || selection.Pins[scenarioIDs[1]] == "" {
		t.Fatalf("deleting a scenario left its pin: %v", selection.Pins)
	}
}

func TestRegisterOverlayDesktopMethodsUseActiveWorkspace(t *testing.T) {
	active := "workspace-a"
	app := newRegisterProfileApp(t, active)
	profile, err := app.SaveRegisterProfile(active, registerprofile.Input{
		Name:     "Lab",
		Default:  &registerprofile.DefaultInput{Password: "shared-secret"},
		Accounts: []registerprofile.AccountInput{{DN: "0200", AuthID: "alice", Password: "alice-secret"}},
		Ranges:   []registerprofile.RangeInput{{StartDN: "1000", EndDN: "1002", Password: "range-secret"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if profile.DNCount != 4 || !profile.HasDefault {
		t.Fatalf("saved profile summary: %+v", profile)
	}
	profiles, err := app.ListRegisterProfiles(active)
	if err != nil || len(profiles) != 1 || profiles[0] != profile {
		t.Fatalf("desktop profile list: %+v %v", profiles, err)
	}
	detail, err := app.GetRegisterProfile(active, profile.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Accounts) != 1 || detail.Accounts[0] != (registerprofile.Account{DN: "0200", AuthID: "alice", HasPassword: true}) ||
		len(detail.Ranges) != 1 || detail.Ranges[0] != (registerprofile.Range{StartDN: "1000", EndDN: "1002", HasPassword: true}) {
		t.Fatalf("desktop profile detail: %+v", detail)
	}
	serialized, err := json.Marshal(detail)
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{"shared-secret", "alice-secret", "range-secret"} {
		if strings.Contains(string(serialized), secret) {
			t.Fatalf("profile detail exposed a password: %s", serialized)
		}
	}
	if _, err := app.ListRegisterProfiles("workspace-b"); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("inactive workspace was listed: %v", err)
	}
	if _, err := app.GetRegisterProfile("workspace-b", profile.ID); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("inactive workspace profile was read: %v", err)
	}
	if err := app.DeleteRegisterProfile(active, profile.ID, profile.Revision); err != nil {
		t.Fatal(err)
	}
	profiles, err = app.ListRegisterProfiles(active)
	if err != nil || len(profiles) != 0 {
		t.Fatalf("deleted profile remained visible: %+v %v", profiles, err)
	}
}
