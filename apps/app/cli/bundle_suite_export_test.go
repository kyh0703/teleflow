package main

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"teleflow/internal/app/execution/cibundle"
	"teleflow/internal/app/execution/testsuite"
)

const suiteRegistration = `{"nodes":[{"id":"ua","type":"sipInstance","data":{"dn":"1100","pbxHost":"127.0.0.1","registerAuth":true,"authId":"private-username","authPassword":"private-password"}}],"edges":[]}`

func TestBundleSuiteExportRoundTrip(t *testing.T) {
	parent := t.TempDir()
	repo := memoryScenarioRepository{
		{ID: "../one", Name: "A / B", FlowData: suiteRegistration},
		{ID: "two", Name: "A / B", FlowData: suiteRegistration},
	}
	items := []testsuite.Item{
		{ScenarioID: "two", Expectations: []string{"REGISTER=200", "INVITE=200"}, Gate: "asr>=95"},
		{ScenarioID: "../one", Gate: "problems<=0"},
	}
	dir, err := cibundle.WriteSuite(t.Context(), parent, repo, items)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(dir) != parent {
		t.Fatalf("not a new child of the selected directory: %s", dir)
	}
	assertBundleDirectory(t, dir, []string{"case-01.json", "case-02.json", "suite.json"})
	manifest := filepath.Join(dir, "suite.json")
	entries, root, err := loadBundleSuite(manifest)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	if len(entries) != 2 {
		t.Fatalf("expected both selected cases: %+v", entries)
	}
	for i, entry := range entries {
		data, err := root.ReadFile(entry.bundle)
		if err != nil || bytes.Contains(data, []byte("private-")) {
			t.Fatalf("bundle %d inaccessible or contains desktop credentials: %v", i, err)
		}
		bundle, err := decodeBundleFile(entry.bundle, root)
		if err != nil {
			t.Fatal(err)
		}
		scenario, err := bundle.Resolve(func(string) (string, bool) { return "runner-value", true })
		if err != nil {
			t.Fatal(err)
		}
		want := items[i]
		if scenario.ID != want.ScenarioID || !slices.Equal(bundle.Expectations, want.Expectations) || bundle.Gate != want.Gate {
			t.Fatalf("case %d changed scenario or checks: %s %v %q", i, scenario.ID, bundle.Expectations, bundle.Gate)
		}
	}
	cfg := commandConfig{suitePath: manifest, outputDir: filepath.Join(dir, "results"), timeout: 2 * time.Second}
	t.Setenv("TELEFLOW_CASE_CASE_01_NODE_1_AUTH_USERNAME", "")
	t.Setenv("TELEFLOW_CASE_CASE_02_NODE_1_AUTH_USERNAME", "")
	var stdout, stderr bytes.Buffer
	if code := newBundleTestCLI(t, &stdout, &stderr).executeBundleSuite(t.Context(), cfg); code != exitFailure {
		t.Fatalf("expected missing runner inputs to fail, exit=%d: %s", code, &stderr)
	}
	report, junit := readBundleSuiteTestReports(t, cfg.outputDir)
	if len(report.Cases) != 2 || junit.Failures != 2 || !strings.Contains(report.Cases[0].Reason, "TELEFLOW_CASE_CASE_01_NODE_1_AUTH_USERNAME") || !strings.Contains(report.Cases[1].Reason, "TELEFLOW_CASE_CASE_02_NODE_1_AUTH_USERNAME") {
		t.Fatalf("expected case-scoped input errors: %+v %+v", report, junit)
	}
}

func TestBundleSuiteExportCleansUpFailures(t *testing.T) {
	repo := memoryScenarioRepository{{ID: "a", FlowData: suiteRegistration}, {ID: "b", FlowData: suiteRegistration}}
	first := testsuite.Item{ScenarioID: "a", Gate: "asr>=90"}
	for _, tc := range []struct {
		name  string
		items []testsuite.Item
		want  string
	}{
		{"empty", nil, "1 to 50"},
		{"too many", make([]testsuite.Item, 51), "1 to 50"},
		{"empty ID", []testsuite.Item{first, {ScenarioID: " ", Gate: "asr>=90"}}, "scenario ID"},
		{"duplicate ID", []testsuite.Item{first, {ScenarioID: " a ", Gate: "asr>=90"}}, "duplicate"},
		{"missing scenario", []testsuite.Item{first, {ScenarioID: "private-missing", Gate: "asr>=90"}}, "load"},
		{"bad rule", []testsuite.Item{first, {ScenarioID: "b", Expectations: []string{"private-value"}}}, "expectation"},
		{"no checks", []testsuite.Item{first, {ScenarioID: "b"}}, "at least one"},
		{"unsafe local check", []testsuite.Item{first, {ScenarioID: "b", Gate: "asr>=90", LocalOnly: true}}, "local-only"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			parent := t.TempDir()
			original := filepath.Join(parent, "suite.json")
			if err := os.WriteFile(original, []byte("existing"), 0o600); err != nil {
				t.Fatal(err)
			}
			dir, err := cibundle.WriteSuite(t.Context(), parent, repo, tc.items)
			if err == nil || !strings.Contains(err.Error(), tc.want) || strings.Contains(err.Error(), "private-") || dir != "" {
				t.Fatalf("expected redacted %s error, got %q %v", tc.want, dir, err)
			}
			assertBundleDirectory(t, parent, []string{"suite.json"})
			if data, err := os.ReadFile(original); err != nil || string(data) != "existing" {
				t.Fatalf("existing file changed: %q %v", data, err)
			}
		})
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	parent := t.TempDir()
	if dir, err := cibundle.WriteSuite(ctx, parent, repo, []testsuite.Item{first}); !errors.Is(err, context.Canceled) || dir != "" {
		t.Fatalf("canceled export returned %q %v", dir, err)
	}
	assertBundleDirectory(t, parent, nil)
}
