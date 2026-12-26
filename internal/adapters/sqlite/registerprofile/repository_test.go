package registerprofile

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/uptrace/bun/driver/sqliteshim"

	app "teleflow/internal/app/registerprofile"
)

const (
	desktop = "desktop"
	server  = "server.4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817"
)

func openRepository(t *testing.T, path string) *Repository {
	t.Helper()
	repo, err := NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = repo.Close() })
	return repo
}

func record(scope, id, revision, name string) app.Record {
	return app.Record{
		Scope: scope, ID: id, Revision: revision, Name: name, NameKey: strings.ToLower(name),
		DNCount: 650000, HasDefault: true, DefaultAuthID: "shared", Sealed: []byte{0, 1, 2, 0xff},
	}
}

func assertStored(t *testing.T, repo *Repository, want app.Record) {
	t.Helper()
	got, err := repo.Get(t.Context(), want.Scope, want.ID)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("Get(%s, %s) = %+v, %v; want %+v", want.Scope, want.ID, got, err, want)
	}
}

func TestRegisterOverlayRepositoryRoundTripsAcrossReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "register-profiles.db")
	repo := openRepository(t, path)
	first := record(desktop, "id-1", "rev-1", "Lab A")
	second := app.Record{Scope: desktop, ID: "id-2", Revision: "rev-2", Name: "Empty", NameKey: "empty", Sealed: []byte{9}}
	for _, row := range []app.Record{first, second} {
		if err := repo.Insert(t.Context(), row); err != nil {
			t.Fatal(err)
		}
	}
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}

	repo = openRepository(t, path)
	assertStored(t, repo, first)
	assertStored(t, repo, second)
	listed, err := repo.List(t.Context(), desktop)
	if err != nil || len(listed) != 2 {
		t.Fatalf("List() = %+v, %v", listed, err)
	}
	for _, row := range listed {
		want := first
		if row.ID == second.ID {
			want = second
		}
		want.Sealed = nil
		if !reflect.DeepEqual(row, want) {
			t.Fatalf("listed row = %+v, want metadata %+v without the sealed blob", row, want)
		}
	}
	if _, err := repo.Get(t.Context(), desktop, "missing"); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("Get(missing) error = %v, want ErrRowNotFound", err)
	}
}

func TestRegisterOverlayRepositoryKeepsNameKeysUnique(t *testing.T) {
	repo := openRepository(t, filepath.Join(t.TempDir(), "register-profiles.db"))
	first := record(desktop, "id-1", "rev-1", "Office")
	second := record(desktop, "id-2", "rev-2", "Other")
	for _, row := range []app.Record{first, second} {
		if err := repo.Insert(t.Context(), row); err != nil {
			t.Fatal(err)
		}
	}
	if err := repo.Insert(t.Context(), record(desktop, "id-3", "rev-3", "OFFICE")); !errors.Is(err, app.ErrRowConflict) {
		t.Fatalf("insert with a taken name key error = %v, want ErrRowConflict", err)
	}
	if err := repo.Insert(t.Context(), record(desktop, "id-1", "rev-9", "Unique")); !errors.Is(err, app.ErrRowConflict) {
		t.Fatalf("insert with a taken id error = %v, want ErrRowConflict", err)
	}
	if err := repo.Update(t.Context(), "rev-2", record(desktop, "id-2", "rev-4", "office")); !errors.Is(err, app.ErrRowConflict) {
		t.Fatalf("rename onto a taken name key error = %v, want ErrRowConflict", err)
	}
	assertStored(t, repo, first)
	assertStored(t, repo, second)
	if err := repo.Update(t.Context(), "rev-1", record(desktop, "id-1", "rev-5", "OFFICE")); err != nil {
		t.Fatalf("recasing the own name error = %v", err)
	}
}

func TestRegisterOverlayRepositoryUpdateAndDeleteCompareRevision(t *testing.T) {
	repo := openRepository(t, filepath.Join(t.TempDir(), "register-profiles.db"))
	stored := record(desktop, "id-1", "rev-1", "Lab")
	if err := repo.Insert(t.Context(), stored); err != nil {
		t.Fatal(err)
	}
	next := app.Record{Scope: desktop, ID: "id-1", Revision: "rev-2", Name: "Lab B", NameKey: "lab b", DNCount: 1, Sealed: []byte{7, 7}}
	if err := repo.Update(t.Context(), "rev-0", next); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("stale update error = %v, want ErrRowNotFound", err)
	}
	if err := repo.Delete(t.Context(), desktop, "id-1", "rev-0"); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("stale delete error = %v, want ErrRowNotFound", err)
	}
	assertStored(t, repo, stored)
	if err := repo.Update(t.Context(), "rev-1", next); err != nil {
		t.Fatal(err)
	}
	assertStored(t, repo, next)
	if err := repo.Delete(t.Context(), desktop, "id-1", "rev-1"); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("delete with the replaced revision error = %v, want ErrRowNotFound", err)
	}
	if err := repo.Delete(t.Context(), desktop, "id-1", "rev-2"); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Get(t.Context(), desktop, "id-1"); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("deleted row Get() error = %v, want ErrRowNotFound", err)
	}
	if err := repo.Update(t.Context(), "rev-2", next); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("update of a deleted row error = %v, want ErrRowNotFound", err)
	}
}

func TestRegisterOverlayRepositoryFiltersEveryOperationByScope(t *testing.T) {
	repo := openRepository(t, filepath.Join(t.TempDir(), "register-profiles.db"))
	mine := record(desktop, "id-1", "rev-1", "Lab")
	theirs := record(server, "id-1", "rev-1", "lab")
	theirs.Sealed = []byte{4, 2}
	other := record(server, "id-2", "rev-2", "Other")
	for _, row := range []app.Record{mine, theirs, other} {
		if err := repo.Insert(t.Context(), row); err != nil {
			t.Fatalf("insert %s/%s: %v", row.Scope, row.ID, err)
		}
	}
	listed, err := repo.List(t.Context(), desktop)
	if err != nil || len(listed) != 1 || listed[0].Scope != desktop || listed[0].ID != "id-1" {
		t.Fatalf("List(desktop) = %+v, %v; want only the desktop row", listed, err)
	}
	if _, err := repo.Get(t.Context(), desktop, "id-2"); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("Get() across scopes error = %v, want ErrRowNotFound", err)
	}
	stolen := record(desktop, "id-2", "rev-3", "Stolen")
	if err := repo.Update(t.Context(), "rev-2", stolen); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("Update() across scopes error = %v, want ErrRowNotFound", err)
	}
	if err := repo.Delete(t.Context(), desktop, "id-2", "rev-2"); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("Delete() across scopes error = %v, want ErrRowNotFound", err)
	}
	renamed := record(desktop, "id-1", "rev-4", "Other")
	if err := repo.Update(t.Context(), "rev-1", renamed); err != nil {
		t.Fatalf("name taken only in another scope blocked a rename: %v", err)
	}
	if err := repo.Delete(t.Context(), desktop, "id-1", "rev-4"); err != nil {
		t.Fatal(err)
	}
	assertStored(t, repo, theirs)
	assertStored(t, repo, other)
	if listed, err := repo.List(t.Context(), desktop); err != nil || len(listed) != 0 {
		t.Fatalf("List(desktop) after delete = %+v, %v", listed, err)
	}
}

func TestRegisterOverlayRepositoryStopsOnCancelledContext(t *testing.T) {
	repo := openRepository(t, filepath.Join(t.TempDir(), "register-profiles.db"))
	if err := repo.Insert(t.Context(), record(desktop, "id-1", "rev-1", "Lab")); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := repo.Get(ctx, desktop, "id-1"); !errors.Is(err, context.Canceled) {
		t.Fatalf("Get() with a cancelled context error = %v", err)
	}
	if err := repo.Delete(ctx, desktop, "id-1", "rev-1"); !errors.Is(err, context.Canceled) {
		t.Fatalf("Delete() with a cancelled context error = %v", err)
	}
	if _, err := repo.Get(t.Context(), desktop, "id-1"); err != nil {
		t.Fatalf("cancelled delete removed the row: %v", err)
	}
}

func TestRegisterOverlayRepositoryWritesWithFullSynchronous(t *testing.T) {
	repo := openRepository(t, filepath.Join(t.TempDir(), "register-profiles.db"))
	var synchronous int
	if err := repo.db.QueryRowContext(t.Context(), "PRAGMA synchronous").Scan(&synchronous); err != nil {
		t.Fatal(err)
	}
	if synchronous != 2 {
		t.Fatalf("PRAGMA synchronous = %d, want 2 (FULL) so an insert survives power loss before the keyring delete", synchronous)
	}
}

func assertSelection(t *testing.T, repo *Repository, scope, wantDefault string, wantPins map[string]string) {
	t.Helper()
	selection, err := repo.Selection(t.Context(), scope)
	if err != nil {
		t.Fatal(err)
	}
	if selection.DefaultProfileID != wantDefault || selection.Pins == nil || !reflect.DeepEqual(selection.Pins, wantPins) {
		t.Fatalf("Selection(%s) = %+v, want default %q and pins %v", scope, selection, wantDefault, wantPins)
	}
}

func TestRegisterOverlayRepositoryKeepsProfilesWhenOpeningTodaysDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "register-profiles.db")
	old, err := sql.Open(sqliteshim.ShimName, sqliteDSN(path))
	if err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS register_profiles (
			scope TEXT NOT NULL,
			id TEXT NOT NULL,
			revision TEXT NOT NULL,
			name TEXT NOT NULL,
			name_key TEXT NOT NULL,
			dn_count INTEGER NOT NULL,
			has_default INTEGER NOT NULL,
			default_auth_id TEXT NOT NULL,
			sealed BLOB NOT NULL,
			updated_at INTEGER NOT NULL,
			PRIMARY KEY (scope, id),
			UNIQUE (scope, name_key)
		)`,
		`INSERT INTO register_profiles VALUES ('desktop', 'id-1', 'rev-1', 'Lab A', 'lab a', 3, 1, 'shared', x'000102ff', 1)`,
	} {
		if _, err := old.ExecContext(t.Context(), statement); err != nil {
			t.Fatal(err)
		}
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}

	repo := openRepository(t, path)
	assertStored(t, repo, app.Record{
		Scope: desktop, ID: "id-1", Revision: "rev-1", Name: "Lab A", NameKey: "lab a",
		DNCount: 3, HasDefault: true, DefaultAuthID: "shared", Sealed: []byte{0, 1, 2, 0xff},
	})
	assertSelection(t, repo, desktop, "", map[string]string{})
	if err := repo.SetDefault(t.Context(), desktop, "id-1"); err != nil {
		t.Fatal(err)
	}
	if err := repo.Pin(t.Context(), desktop, "scenario-1", "id-1"); err != nil {
		t.Fatal(err)
	}
	assertSelection(t, repo, desktop, "id-1", map[string]string{"scenario-1": "id-1"})
}

func TestRegisterOverlayRepositorySelectionSetsReplacesAndClears(t *testing.T) {
	path := filepath.Join(t.TempDir(), "register-profiles.db")
	repo := openRepository(t, path)
	for _, row := range []app.Record{record(desktop, "id-1", "rev-1", "One"), record(desktop, "id-2", "rev-2", "Two")} {
		if err := repo.Insert(t.Context(), row); err != nil {
			t.Fatal(err)
		}
	}
	assertSelection(t, repo, desktop, "", map[string]string{})
	for name, set := range map[string]func() error{
		"SetDefault": func() error { return repo.SetDefault(t.Context(), desktop, "missing") },
		"Pin":        func() error { return repo.Pin(t.Context(), desktop, "scenario-1", "missing") },
		"PinIfUnset": func() error { return repo.PinIfUnset(t.Context(), desktop, "scenario-1", "missing") },
	} {
		if err := set(); !errors.Is(err, app.ErrRowNotFound) {
			t.Fatalf("%s to a missing profile error = %v, want ErrRowNotFound", name, err)
		}
	}
	assertSelection(t, repo, desktop, "", map[string]string{})

	steps := []func() error{
		func() error { return repo.SetDefault(t.Context(), desktop, "id-1") },
		func() error { return repo.SetDefault(t.Context(), desktop, "id-2") },
		func() error { return repo.PinIfUnset(t.Context(), desktop, "scenario-1", "id-1") },
		func() error { return repo.PinIfUnset(t.Context(), desktop, "scenario-1", "id-2") },
		func() error { return repo.Pin(t.Context(), desktop, "scenario-2", "id-1") },
		func() error { return repo.Pin(t.Context(), desktop, "scenario-2", "id-2") },
		func() error { return repo.Pin(t.Context(), desktop, "scenario-3", "id-2") },
	}
	for i, step := range steps {
		if err := step(); err != nil {
			t.Fatalf("step %d: %v", i+1, err)
		}
	}
	if err := repo.PinIfUnset(t.Context(), desktop, "scenario-1", "missing"); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("PinIfUnset to a missing profile on a pinned scenario error = %v, want ErrRowNotFound", err)
	}
	want := map[string]string{"scenario-1": "id-1", "scenario-2": "id-2", "scenario-3": "id-2"}
	assertSelection(t, repo, desktop, "id-2", want)
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}

	repo = openRepository(t, path)
	assertSelection(t, repo, desktop, "id-2", want)
	if err := repo.Pin(t.Context(), desktop, "scenario-3", ""); err != nil {
		t.Fatal(err)
	}
	if err := repo.Pin(t.Context(), desktop, "never-pinned", ""); err != nil {
		t.Fatalf("clearing a missing pin error = %v", err)
	}
	if err := repo.SetDefault(t.Context(), desktop, ""); err != nil {
		t.Fatal(err)
	}
	assertSelection(t, repo, desktop, "", map[string]string{"scenario-1": "id-1", "scenario-2": "id-2"})
}

func TestRegisterOverlayRepositoryDeleteRemovesDefaultAndPinsOfThatProfile(t *testing.T) {
	repo := openRepository(t, filepath.Join(t.TempDir(), "register-profiles.db"))
	for _, row := range []app.Record{record(desktop, "id-1", "rev-1", "One"), record(desktop, "id-2", "rev-2", "Two")} {
		if err := repo.Insert(t.Context(), row); err != nil {
			t.Fatal(err)
		}
	}
	for i, step := range []func() error{
		func() error { return repo.SetDefault(t.Context(), desktop, "id-1") },
		func() error { return repo.Pin(t.Context(), desktop, "scenario-1", "id-1") },
		func() error { return repo.Pin(t.Context(), desktop, "scenario-2", "id-2") },
		func() error { return repo.Pin(t.Context(), desktop, "scenario-3", "id-1") },
	} {
		if err := step(); err != nil {
			t.Fatalf("step %d: %v", i+1, err)
		}
	}
	if err := repo.Delete(t.Context(), desktop, "id-1", "stale"); !errors.Is(err, app.ErrRowNotFound) {
		t.Fatalf("stale delete error = %v", err)
	}
	assertSelection(t, repo, desktop, "id-1", map[string]string{"scenario-1": "id-1", "scenario-2": "id-2", "scenario-3": "id-1"})
	if err := repo.Delete(t.Context(), desktop, "id-1", "rev-1"); err != nil {
		t.Fatal(err)
	}
	assertSelection(t, repo, desktop, "", map[string]string{"scenario-2": "id-2"})
	if err := repo.Delete(t.Context(), desktop, "id-2", "rev-2"); err != nil {
		t.Fatal(err)
	}
	assertSelection(t, repo, desktop, "", map[string]string{})
}

func TestRegisterOverlayRepositorySelectionStaysInsideItsScope(t *testing.T) {
	repo := openRepository(t, filepath.Join(t.TempDir(), "register-profiles.db"))
	for _, row := range []app.Record{
		record(desktop, "shared-id", "rev-1", "Lab"),
		record(server, "shared-id", "rev-1", "Lab"),
		record(server, "server-only", "rev-2", "Other"),
	} {
		if err := repo.Insert(t.Context(), row); err != nil {
			t.Fatal(err)
		}
	}
	for name, set := range map[string]func() error{
		"SetDefault": func() error { return repo.SetDefault(t.Context(), desktop, "server-only") },
		"Pin":        func() error { return repo.Pin(t.Context(), desktop, "scenario-1", "server-only") },
		"PinIfUnset": func() error { return repo.PinIfUnset(t.Context(), desktop, "scenario-1", "server-only") },
	} {
		if err := set(); !errors.Is(err, app.ErrRowNotFound) {
			t.Fatalf("%s to a profile of another scope error = %v, want ErrRowNotFound", name, err)
		}
	}
	for i, step := range []func() error{
		func() error { return repo.SetDefault(t.Context(), server, "shared-id") },
		func() error { return repo.Pin(t.Context(), server, "scenario-1", "shared-id") },
		func() error { return repo.SetDefault(t.Context(), desktop, "shared-id") },
		func() error { return repo.Pin(t.Context(), desktop, "scenario-1", "shared-id") },
		func() error { return repo.Pin(t.Context(), desktop, "scenario-2", "shared-id") },
	} {
		if err := step(); err != nil {
			t.Fatalf("step %d: %v", i+1, err)
		}
	}
	assertSelection(t, repo, server, "shared-id", map[string]string{"scenario-1": "shared-id"})
	assertSelection(t, repo, desktop, "shared-id", map[string]string{"scenario-1": "shared-id", "scenario-2": "shared-id"})

	if err := repo.Pin(t.Context(), desktop, "scenario-1", ""); err != nil {
		t.Fatal(err)
	}
	if err := repo.Delete(t.Context(), desktop, "shared-id", "rev-1"); err != nil {
		t.Fatal(err)
	}
	assertSelection(t, repo, desktop, "", map[string]string{})
	assertSelection(t, repo, server, "shared-id", map[string]string{"scenario-1": "shared-id"})
}

func TestRegisterOverlayRepositoryNeverKeepsSelectionOfConcurrentlyDeletedProfile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "register-profiles.db")
	setter := openRepository(t, path)
	deleter := openRepository(t, path)
	if err := setter.Insert(t.Context(), record(desktop, "keeper", "rev-0", "Keeper")); err != nil {
		t.Fatal(err)
	}
	for round := range 40 {
		id := fmt.Sprintf("id-%d", round)
		scenario := fmt.Sprintf("scenario-%d", round)
		if err := setter.Insert(t.Context(), record(desktop, id, "rev-1", id)); err != nil {
			t.Fatal(err)
		}
		var group sync.WaitGroup
		deleted := make(chan error, 1)
		group.Go(func() { deleted <- deleter.Delete(t.Context(), desktop, id, "rev-1") })
		group.Go(func() { _ = setter.SetDefault(t.Context(), desktop, id) })
		group.Go(func() { _ = setter.Pin(t.Context(), desktop, scenario, id) })
		group.Go(func() { _ = setter.PinIfUnset(t.Context(), desktop, scenario+"-unset", id) })
		group.Wait()
		if err := <-deleted; err != nil {
			t.Fatalf("round %d: delete error = %v", round, err)
		}
		selection, err := setter.Selection(t.Context(), desktop)
		if err != nil {
			t.Fatal(err)
		}
		if selection.DefaultProfileID != "" || len(selection.Pins) != 0 {
			t.Fatalf("round %d: selection %+v still points at the deleted profile", round, selection)
		}
	}
}

func TestRegisterOverlayRepositoryStoresNoProfileInterval(t *testing.T) {
	repo := openRepository(t, filepath.Join(t.TempDir(), "register-profiles.db"))
	rows, err := repo.db.QueryContext(t.Context(), `SELECT name FROM pragma_table_info('register_profiles')`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var columns []string
	for rows.Next() {
		var column string
		if err := rows.Scan(&column); err != nil {
			t.Fatal(err)
		}
		columns = append(columns, column)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	want := []string{"scope", "id", "revision", "name", "name_key", "dn_count", "has_default", "default_auth_id", "sealed", "updated_at"}
	if !reflect.DeepEqual(columns, want) {
		t.Fatalf("register_profiles columns = %v, want %v", columns, want)
	}
}
