package main

import (
	"database/sql"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"teleflow/internal/adapters/sip/diago"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/config"
	"teleflow/internal/core/scenario/domain"
)

func TestDesktopWorkspaceRestart(t *testing.T) {
	const launchKey = "TELEFLOW_WORKSPACE_TEST_LAUNCH"
	launch := os.Getenv(launchKey)
	if launch == "" {
		home := t.TempDir()
		t.Setenv("HOME", home)
		t.Setenv("XDG_CONFIG_HOME", home)
		t.Setenv("AppData", home)
		executable, err := os.Executable()
		if err != nil {
			t.Fatal(err)
		}
		for _, stage := range []string{"initial", "customer", "return"} {
			cmd := exec.CommandContext(t.Context(), executable, "-test.run=^TestDesktopWorkspaceRestart$")
			cmd.Env = append(os.Environ(), launchKey+"="+stage)
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Fatalf("%s launch: %v\n%s", stage, err, out)
			}
		}
		return
	}
	if err := config.InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	a := NewApp()
	a.ctx = t.Context()
	t.Cleanup(func() {
		if err := a.ServiceShutdown(); err != nil {
			t.Error(err)
		}
	})
	dir, err := config.WorkspaceDir()
	if err != nil {
		t.Fatal(err)
	}
	const profiles = `[ {"id":"hq","name":"HQ","host":"pbx.example.com","port":"5060","transport":"UDP","registerInterval":"300"} ]`
	const private = "one-customer-only"
	ctx := t.Context()
	if launch == "initial" {
		if revision, err := a.SavePBXProfiles("default", "", profiles); err != nil || revision != profiles {
			t.Fatalf("save profiles: %q, %v", revision, err)
		}
		if err := a.scenarioRepo.InstallScenarioPack(ctx, "private", func() ([]domain.Scenario, error) {
			return []domain.Scenario{{ID: private, ProjectID: "default", Name: "Private", FlowData: `{}`}}, nil
		}); err != nil {
			t.Fatal(err)
		}
		if err := a.scenarioRepo.SaveTestRun(ctx, testhistory.Run{ScenarioID: private, StartedAt: 100, FinishedAt: 200, Verdict: testhistory.Verdict{Passed: true, Execution: "completed"}}); err != nil {
			t.Fatal(err)
		}
		if _, err := a.engineBinding.SaveMonitorAlertSettings(true, "generic", "https://example.com/customer"); err != nil {
			t.Fatal(err)
		}
		created, err := a.CreateWorkspace("Production", true)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := a.StartLocalPCAP(60, true); err != nil {
			t.Fatal(err)
		}
		if _, err := a.SelectWorkspace(created.Workspaces[1].ID); !errors.Is(err, errWorkspaceBusy) {
			t.Fatalf("accepted a workspace switch during packet capture: %v", err)
		}
		if _, err := a.UpdateWorkspace("default", "Renamed", true); !errors.Is(err, errWorkspaceBusy) {
			t.Fatalf("changed workspace protection during packet capture: %v", err)
		}
		a.StopLocalPCAP()
		target := created.Workspaces[1].ID
		scenarios, engine := a.scenarioBinding, a.engineBinding
		broken := filepath.Join(dir, "workspaces", target, "scenarios.db")
		if err := os.MkdirAll(broken, 0o700); err != nil {
			t.Fatal(err)
		}
		if _, err := a.SelectWorkspace(target); err == nil {
			t.Fatal("switched to an unusable customer database")
		}
		if state, err := a.GetWorkspaces(); err != nil || state.ActiveID != "default" || state.NextID != "default" {
			t.Fatalf("failed switch changed workspace: %+v %v", state, err)
		}
		if _, err := scenarios.LoadScenario(private); err != nil {
			t.Fatal(err)
		}
		if err := os.Remove(broken); err != nil {
			t.Fatal(err)
		}
		if switched, err := a.SelectWorkspace(target); err != nil || switched.ActiveID != target || !config.ProductionWorkspace() {
			t.Fatalf("customer not active immediately: %+v %v", switched, err)
		}
		if _, err := scenarios.LoadScenario(private); !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("registered binding returned old scenario: %v", err)
		}
		if settings, err := engine.GetMonitorAlertSettings(); err != nil || settings.Enabled {
			t.Fatalf("old customer webhook remained active: %+v %v", settings, err)
		}
		if status := a.LocalPCAPStatus(); status.Name != "" {
			t.Fatalf("old capture still visible: %+v", status)
		}
		dir, err = config.WorkspaceDir()
		if err != nil {
			t.Fatal(err)
		}
	}
	production := launch != "return"
	state, err := a.GetWorkspaces()
	if err != nil || (state.ActiveID != "default") != production {
		t.Fatalf("wrong active identity: %+v, %v", state, err)
	}
	if launch == "initial" {
		if got, err := a.GetPBXProfiles("default"); err == nil || got != "" {
			t.Fatalf("stale client read another workspace: %q, %v", got, err)
		}
		if _, err := a.SavePBXProfiles("default", "", "[]"); err == nil {
			t.Fatal("stale client initialized the active workspace")
		}
		if got, err := a.GetPBXProfiles(state.ActiveID); err != nil || got != "" {
			t.Fatalf("new workspace inherited PBX profiles: %q, %v", got, err)
		}
		if _, err := a.SavePBXProfiles(state.ActiveID, "", "[]"); err != nil {
			t.Fatal(err)
		}
	} else if launch == "customer" {
		if got, err := a.GetPBXProfiles(state.ActiveID); err != nil || got != "[]" {
			t.Fatalf("lost cleared PBX profiles on restart: %q, %v", got, err)
		}
	} else if got, err := a.GetPBXProfiles("default"); err != nil || got != profiles {
		t.Fatalf("lost default PBX profiles after restart: %q, %v", got, err)
	}
	settings, err := a.engineBinding.GetMonitorAlertSettings()
	if err != nil || settings.Enabled == production {
		t.Fatalf("wrong customer webhook: %+v, %v", settings, err)
	}
	_, err = a.scenarioRepo.LoadScenario(ctx, private)
	if production && !errors.Is(err, sql.ErrNoRows) || !production && err != nil {
		t.Fatalf("wrong customer scenario: %v", err)
	}
	history, err := a.ListRecentTestRuns()
	if err != nil || production && len(history) != 0 || !production && len(history) != 1 {
		t.Fatalf("wrong customer history: %+v, %v", history, err)
	}
	path := filepath.Join(dir, "recordings", "call-12345.wav")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	wav := []byte("RIFF\x28\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x02\x00\x40\x1f\x00\x00\x00\x7d\x00\x00\x04\x00\x10\x00data\x04\x00\x00\x00\x01\x02\x03\x04")
	if err := os.WriteFile(path, wav, 0o600); err != nil {
		t.Fatal(err)
	}
	if a.recordings.Publish(path) == "" {
		t.Fatal("could not access this customer's recording")
	}
	if launch != "customer" {
		return
	}
	legacy := filepath.Join(filepath.Dir(filepath.Dir(dir)), "recordings", "call-12345.wav")
	if a.recordings.Publish(legacy) != "" {
		t.Fatal("published a different customer's recording")
	}
	const pool = `{"nodes":[{"id":"pool","type":"trunkPool","data":{"pbxHost":"127.0.0.1","cps":1,"maxCall":3,"concurrencyCall":1}},{"id":"hold","type":"event","data":{"event":"Timeout","timeout":500}}],"edges":[{"id":"a","source":"pool","target":"hold"}]}`
	saved, err := a.scenarioRepo.CreateScenarioWithFlowData(ctx, "default", "Load", pool)
	if err != nil {
		t.Fatal(err)
	}
	engine := diago.NewEngine(a.scenarioRepo)
	if err := engine.StartScenario(saved.ID); err == nil || !strings.Contains(err.Error(), "production") || engine.IsRunning() {
		t.Fatalf("switch bypassed production guard: %v", err)
	}
	if state, err := a.SelectWorkspace("default"); err != nil || state.ActiveID != "default" || config.ProductionWorkspace() {
		t.Fatalf("failed to return to default: %+v %v", state, err)
	}
	if _, err := a.scenarioBinding.LoadScenario(private); err != nil {
		t.Fatal(err)
	}
}
