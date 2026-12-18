package main

import (
	"path/filepath"
	"testing"
	"time"

	"teleflow/internal/config"
)

func TestSetLogDirectoryRelocatesStorageAndRejectsWhileBusy(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("AppData", home)
	if err := config.InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	app := NewApp()
	app.ctx = t.Context()
	t.Cleanup(func() {
		if err := app.ServiceShutdown(); err != nil {
			t.Error(err)
		}
	})
	workspace, err := config.WorkspaceDir()
	if err != nil {
		t.Fatal(err)
	}
	if directory, err := app.GetLogDirectory(); err != nil || directory != workspace {
		t.Fatalf("initial log directory = %q, %v", directory, err)
	}

	target := filepath.Join(t.TempDir(), "custom-logs")
	if _, err := app.SetLogDirectory(target); err != nil {
		t.Fatalf("SetLogDirectory: %v", err)
	}
	if directory, err := app.GetLogDirectory(); err != nil || directory != target {
		t.Fatalf("log directory after move = %q, %v", directory, err)
	}
	storage, err := app.logBinding.GetLogStorage()
	if err != nil {
		t.Fatalf("storage after move: %v", err)
	}
	if storage.Path != filepath.Join(target, "logs.db") {
		t.Fatalf("log database path = %q", storage.Path)
	}

	app.localPackets.Start(target, 5*time.Second)
	if _, err := app.SetLogDirectory(workspace); err == nil {
		t.Fatal("accepted a log location change during capture")
	}
	app.localPackets.Stop()

	if _, err := app.SetLogDirectory(workspace); err != nil {
		t.Fatalf("restore log directory: %v", err)
	}
	if directory, err := app.GetLogDirectory(); err != nil || directory != workspace {
		t.Fatalf("restored log directory = %q, %v", directory, err)
	}
}
