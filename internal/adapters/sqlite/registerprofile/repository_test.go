package registerprofile

import (
	"context"
	"errors"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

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
		Interval: 4294967295, DNCount: 650000, HasDefault: true, DefaultAuthID: "shared", Sealed: []byte{0, 1, 2, 0xff},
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
	next := app.Record{Scope: desktop, ID: "id-1", Revision: "rev-2", Name: "Lab B", NameKey: "lab b", Interval: 60, DNCount: 1, Sealed: []byte{7, 7}}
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
