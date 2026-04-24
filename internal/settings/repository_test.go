package settings

import (
	"path/filepath"
	"testing"
)

func TestRepositoryPBXInstanceCRUD(t *testing.T) {
	repo, err := NewRepository(filepath.Join(t.TempDir(), "settings.db"))
	if err != nil {
		t.Fatalf("failed to create repository: %v", err)
	}
	defer repo.Close()

	created, err := repo.CreatePBXInstance()
	if err != nil {
		t.Fatalf("failed to create PBX instance: %v", err)
	}
	if created.ID == "" {
		t.Fatal("expected generated id")
	}

	created.Name = "Local PBX"
	created.Host = " 127.0.0.1 "
	created.Port = "5070"
	created.Transport = "tcp"
	created.RegisterInterval = "600"
	updated, err := repo.UpdatePBXInstance(*created)
	if err != nil {
		t.Fatalf("failed to update PBX instance: %v", err)
	}
	if updated.Host != "127.0.0.1" || updated.Transport != "TCP" {
		t.Fatalf("expected normalized endpoint, got %+v", updated)
	}

	loaded, err := repo.GetPBXInstance(created.ID)
	if err != nil {
		t.Fatalf("failed to load PBX instance: %v", err)
	}
	if loaded == nil || loaded.Name != "Local PBX" {
		t.Fatalf("expected saved PBX instance, got %+v", loaded)
	}

	if err := repo.DeletePBXInstance(created.ID); err != nil {
		t.Fatalf("failed to delete PBX instance: %v", err)
	}
	loaded, err = repo.GetPBXInstance(created.ID)
	if err != nil {
		t.Fatalf("failed to reload deleted PBX instance: %v", err)
	}
	if loaded != nil {
		t.Fatalf("expected deleted PBX instance to be absent, got %+v", loaded)
	}
}
