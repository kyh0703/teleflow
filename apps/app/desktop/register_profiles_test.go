package main

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	registerprofilesqlite "teleflow/internal/adapters/sqlite/registerprofile"
	"teleflow/internal/app/registerprofile"
)

func TestRegisterOverlayDesktopMethodsUseActiveWorkspace(t *testing.T) {
	active := "workspace-a"
	store, err := registerprofilesqlite.NewRepository(filepath.Join(t.TempDir(), "register-profiles.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := store.Close(); err != nil {
			t.Error(err)
		}
	})
	app := &App{registerProfiles: registerprofile.New(store, newMemoryRegisterKeys(), emptyRegisterLegacy{}, func() (string, error) { return active, nil })}
	profile, err := app.SaveRegisterProfile(active, registerprofile.Input{
		Name:     "Lab",
		Interval: 120,
		Default:  &registerprofile.DefaultInput{Password: "shared-secret"},
		Accounts: []registerprofile.AccountInput{{DN: "0200", AuthID: "alice", Password: "alice-secret"}},
		Ranges:   []registerprofile.RangeInput{{StartDN: "1000", EndDN: "1002", Password: "range-secret"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if profile.DNCount != 4 || !profile.HasDefault || profile.Interval != 120 {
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
	if len(detail.Accounts) != 1 || detail.Accounts[0] != (registerprofile.Account{DN: "0200", AuthID: "alice"}) ||
		len(detail.Ranges) != 1 || detail.Ranges[0] != (registerprofile.Range{StartDN: "1000", EndDN: "1002"}) {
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
