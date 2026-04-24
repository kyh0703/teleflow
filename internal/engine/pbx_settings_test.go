package engine

import "testing"

type fakePBXResolver struct {
	byID          map[string]PBXSettings
	defaultValue  PBXSettings
	defaultExists bool
}

func (f fakePBXResolver) GetPBXSettings(id string) (PBXSettings, bool, error) {
	settings, ok := f.byID[id]
	return settings, ok, nil
}

func (f fakePBXResolver) GetDefaultPBXSettings() (PBXSettings, bool, error) {
	return f.defaultValue, f.defaultExists, nil
}

func TestResolvePBXSettingsUsesSelectedBackendSettingOverSnapshot(t *testing.T) {
	eng := NewEngine(nil)
	eng.SetPBXSettingsResolver(fakePBXResolver{
		byID: map[string]PBXSettings{
			"pbx-1": {
				ID:                      "pbx-1",
				Host:                    "backend.example.com",
				Port:                    "5070",
				Transport:               "TCP",
				RegisterIntervalSeconds: 600,
			},
		},
	})
	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"start-1": {
				Config: SipInstanceConfig{
					ID:                      "start-1",
					PBXInstanceID:           "pbx-1",
					PBXHost:                 "stale.example.com",
					PBXPort:                 "5060",
					PBXTransport:            "UDP",
					RegisterIntervalSeconds: 300,
				},
			},
		},
	}

	if err := eng.resolvePBXSettings(graph); err != nil {
		t.Fatalf("resolvePBXSettings failed: %v", err)
	}

	config := graph.Instances["start-1"].Config
	if config.PBXHost != "backend.example.com" || config.PBXPort != "5070" || config.PBXTransport != "TCP" {
		t.Fatalf("expected backend PBX settings to override stale snapshot, got %+v", config)
	}
	if config.RegisterIntervalSeconds != 600 {
		t.Fatalf("expected backend register interval, got %d", config.RegisterIntervalSeconds)
	}
}

func TestResolvePBXSettingsRejectsMissingSelectedBackendSetting(t *testing.T) {
	eng := NewEngine(nil)
	eng.SetPBXSettingsResolver(fakePBXResolver{byID: map[string]PBXSettings{}})
	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"start-1": {
				Config: SipInstanceConfig{
					ID:            "start-1",
					PBXInstanceID: "pbx-deleted",
					PBXHost:       "stale.example.com",
					PBXPort:       "5060",
					PBXTransport:  "UDP",
				},
			},
		},
	}

	err := eng.resolvePBXSettings(graph)
	if err == nil {
		t.Fatal("expected missing selected PBX setting to fail")
	}
	if graph.Instances["start-1"].Config.PBXHost != "stale.example.com" {
		t.Fatalf("resolvePBXSettings should not mutate stale snapshot on failure, got %+v", graph.Instances["start-1"].Config)
	}
}

func TestResolvePBXSettingsUsesSingleDefaultWhenNoSelectionExists(t *testing.T) {
	eng := NewEngine(nil)
	eng.SetPBXSettingsResolver(fakePBXResolver{
		defaultExists: true,
		defaultValue: PBXSettings{
			ID:        "pbx-default",
			Host:      "default.example.com",
			Port:      "5060",
			Transport: "UDP",
		},
	})
	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"start-1": {
				Config: SipInstanceConfig{ID: "start-1"},
			},
		},
	}

	if err := eng.resolvePBXSettings(graph); err != nil {
		t.Fatalf("resolvePBXSettings failed: %v", err)
	}

	config := graph.Instances["start-1"].Config
	if config.PBXInstanceID != "pbx-default" || config.PBXHost != "default.example.com" {
		t.Fatalf("expected default backend PBX settings, got %+v", config)
	}
}

func TestResolvePBXSettingsRejectsSnapshotOnlyPBXWhenNoDefaultExists(t *testing.T) {
	eng := NewEngine(nil)
	eng.SetPBXSettingsResolver(fakePBXResolver{})
	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"start-1": {
				Config: SipInstanceConfig{
					ID:           "start-1",
					PBXHost:      "snapshot.example.com",
					PBXPort:      "5060",
					PBXTransport: "UDP",
				},
			},
		},
	}

	if err := eng.resolvePBXSettings(graph); err == nil {
		t.Fatal("expected snapshot-only PBX settings to fail without a backend default")
	}
}
