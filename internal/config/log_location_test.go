package config

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestLogDirectoryPersistsAndValidates(t *testing.T) {
	workspaceHome(t)
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	workspace, err := WorkspaceDir()
	if err != nil {
		t.Fatal(err)
	}
	if got, err := LogDirectory(); err != nil || got != workspace {
		t.Fatalf("default log directory = %q, %v", got, err)
	}
	if got, err := LogDBPath(); err != nil || got != filepath.Join(workspace, "logs.db") {
		t.Fatalf("default log database = %q, %v", got, err)
	}

	target := filepath.Join(t.TempDir(), "logs", "nested")
	if err := SetLogDirectory(target); err != nil {
		t.Fatal(err)
	}
	if got, err := LogDirectory(); err != nil || got != target {
		t.Fatalf("configured log directory = %q, %v", got, err)
	}
	if got, err := LogDBPath(); err != nil || got != filepath.Join(target, "logs.db") {
		t.Fatalf("configured log database = %q, %v", got, err)
	}
	if got, err := RecordingsDir(); err != nil || got != filepath.Join(target, "recordings") {
		t.Fatalf("recordings directory = %q, %v", got, err)
	}
	if info, err := os.Stat(filepath.Join(workspace, logLocationFile)); err != nil || !info.Mode().IsRegular() {
		t.Fatalf("log location not persisted: %v", err)
	}

	for _, bad := range []string{"", "relative/path", "   "} {
		if err := SetLogDirectory(bad); err == nil {
			t.Fatalf("accepted invalid log directory %q", bad)
		}
	}
	blocked := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(blocked, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := SetLogDirectory(filepath.Join(blocked, "logs")); err == nil {
		t.Fatal("accepted a log directory under a regular file")
	}

	if err := SetLogDirectory(workspace); err != nil {
		t.Fatal(err)
	}
	if got, err := LogDBPath(); err != nil || got != filepath.Join(workspace, "logs.db") {
		t.Fatalf("reset log database = %q, %v", got, err)
	}
	if _, err := os.Stat(filepath.Join(workspace, logLocationFile)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("reset kept the log location file: %v", err)
	}
}

func TestLogDirectoryRejectsMalformedMetadata(t *testing.T) {
	workspaceHome(t)
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	workspace, err := WorkspaceDir()
	if err != nil {
		t.Fatal(err)
	}
	for _, payload := range []string{"{", `{"directory":"relative"}`, `{"directory":"/missing/teleflow-logs"}`, `{"directory":""}`} {
		if err := os.WriteFile(filepath.Join(workspace, logLocationFile), []byte(payload), 0o600); err != nil {
			t.Fatal(err)
		}
		if payload == `{"directory":""}` {
			if got, err := LogDirectory(); err != nil || got != workspace {
				t.Fatalf("empty directory did not fall back: %q, %v", got, err)
			}
			continue
		}
		if _, err := LogDirectory(); err == nil {
			t.Fatalf("accepted malformed log location %s", payload)
		}
	}
}
