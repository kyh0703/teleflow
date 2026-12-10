package main

import (
	"bytes"
	"os"
	"path/filepath"
	logs "teleflow/internal/adapters/sqlite/runlog"
	scenarios "teleflow/internal/adapters/sqlite/scenario"
	app "teleflow/internal/app/runlog"
	"testing"
)

func TestCLIRunPersistsLogsUnlessDisabled(t *testing.T) {
	for _, disabled := range []bool{false, true} {
		t.Run(map[bool]string{false: "default", true: "disabled"}[disabled], func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "scenarios.db")
			repo, err := scenarios.NewRepository(path)
			if err != nil {
				t.Fatal(err)
			}
			scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", "CLI logged scenario", `{"nodes":[{"id":"one","type":"sipInstance","data":{"label":"One","dn":"100","register":false}}],"edges":[]}`)
			if err != nil {
				t.Fatal(err)
			}
			repo.Close()
			var out, stderr bytes.Buffer
			args := []string{"run", scenario.ID, "--db", path, "--timeout", "2s"}
			if disabled {
				args = append(args, "--no-log-db")
			}
			if code := newCLI(&out, &stderr).execute(args); code != 0 {
				t.Fatalf("exit %d: %s", code, stderr.String())
			}
			logPath := filepath.Join(filepath.Dir(path), "logs.db")
			if disabled {
				if _, err := os.Stat(logPath); !os.IsNotExist(err) {
					t.Fatalf("disabled run created logs.db: %v", err)
				}
				return
			}
			if _, err := os.Stat(logPath); err != nil {
				t.Fatalf("run did not create logs.db: %v", err)
			}
			s, err := logs.Open(logPath)
			if err != nil {
				t.Fatal(err)
			}
			defer s.Close()
			page, err := s.ListRuns(t.Context(), app.RunFilter{})
			if err != nil || len(page.Runs) != 1 {
				t.Fatalf("runs: %+v %v", page, err)
			}
			r := page.Runs[0]
			if r.Kind != "cli" || r.Outcome != "completed" || r.ScenarioID != scenario.ID || r.EventCount == 0 {
				t.Fatalf("run: %+v", r)
			}
		})
	}
}

func TestCLIRunSurvivesBrokenLogDatabase(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "scenarios.db")
	repo, err := scenarios.NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", "Broken log database", `{"nodes":[{"id":"one","type":"sipInstance","data":{"dn":"100","register":false}}],"edges":[]}`)
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "logs.db"), []byte("not a sqlite database"), 0600); err != nil {
		t.Fatal(err)
	}
	var out, stderr bytes.Buffer
	if code := newCLI(&out, &stderr).execute([]string{"run", scenario.ID, "--db", path, "--timeout", "2s"}); code != 0 {
		t.Fatalf("broken logs failed run: %d %s", code, stderr.String())
	}
	if bytes.Count(stderr.Bytes(), []byte("run log storage unavailable")) != 1 {
		t.Fatalf("storage error must be reported once: %s", stderr.String())
	}
}
