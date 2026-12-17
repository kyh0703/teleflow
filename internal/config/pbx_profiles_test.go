package config

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
)

const pbxProfile = `{"id":"hq","name":"HQ","host":"pbx.example.com","port":"5060","transport":"UDP","registerInterval":"300"}`

func pbxCatalogPath(t *testing.T) string {
	t.Helper()
	dir := workspaceHome(t)
	if err := InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	return filepath.Join(dir, "pbx-profiles.json")
}

func TestPBXProfilesCompareExactRevision(t *testing.T) {
	path := pbxCatalogPath(t)
	const initial = "[ " + pbxProfile + " ]"
	if _, err := SavePBXProfiles("default", "", initial); err != nil {
		t.Fatal(err)
	}
	for _, stale := range []string{"", "[" + pbxProfile + "]"} {
		if got, err := SavePBXProfiles("default", stale, "[]"); err == nil || !strings.Contains(err.Error(), "PBX profiles changed") || got != "" {
			t.Fatalf("stale write: %q, %v", got, err)
		}
	}
	const secure = `[{"id":"lab","name":"","host":"127.0.0.1","port":"","transport":"WSS","wsPath":"/sip","registerInterval":"4294967295","tlsServerName":"lab.example.com","tlsCaFile":"ca.pem","tlsKeyFile":"key.pem","tlsCertFile":"cert.pem","srtp":true,"natBindIp":"::1","natSipIp":"192.0.2.5","natSipPort":"+5061","natMediaIp":"192.0.2.10","natSymmetricRtp":false,"registrationPolicy":"dual","secondaryId":"hq","manualFailback":true},` + pbxProfile + `]`
	var wg sync.WaitGroup
	changes := []string{"[]", secure}
	results := make([]error, len(changes))
	for i, update := range changes {
		wg.Go(func() {
			_, results[i] = SavePBXProfiles("default", initial, update)
		})
	}
	wg.Wait()
	winner := -1
	for i, err := range results {
		if err == nil && winner == -1 {
			winner = i
		} else if err == nil || !strings.Contains(err.Error(), "PBX profiles changed") {
			t.Fatalf("expected one conflict, got %v", results)
		}
	}
	if winner == -1 {
		t.Fatalf("neither update succeeded: %v", results)
	}
	if got, err := GetPBXProfiles("default"); err != nil || got != changes[winner] {
		t.Fatalf("lost successful update: %q, %v", got, err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("profiles exposed with mode %v", info.Mode())
	}
}

func TestPBXProfilesRejectSecretsAndInvalidSettings(t *testing.T) {
	const valid = "[" + pbxProfile + "]"
	for name, bad := range map[string]string{
		"null":            "null",
		"trailing":        "[] []",
		"duplicate ids":   "[" + pbxProfile + "," + pbxProfile + "]",
		"missing id":      strings.Replace(valid, `"id":"hq",`, "", 1),
		"missing port":    strings.Replace(valid, `"port":"5060",`, "", 1),
		"null name":       strings.Replace(valid, `"HQ"`, "null", 1),
		"duplicate field": strings.Replace(valid, `"HQ"`, `"secret","name":"HQ"`, 1),
		"password":        strings.Replace(valid, `"HQ"`, `"HQ","authPassword":"secret"`, 1),
		"unknown nested":  strings.Replace(valid, `"HQ"`, `"HQ","account":{"password":"secret"}`, 1),
		"wrong case":      strings.Replace(valid, `"HQ"`, `"HQ","SRTP":false`, 1),
		"wrong bool":      strings.Replace(valid, `"HQ"`, `"HQ","manualFailback":"false"`, 1),
		"inline key":      strings.Replace(valid, `"HQ"`, `"HQ","tlsKeyFile":"-----BEGIN PRIVATE KEY-----secret"`, 1),
		"bad policy":      strings.Replace(valid, `"HQ"`, `"HQ","registrationPolicy":"other"`, 1),
		"invalid host":    strings.Replace(valid, "pbx.example.com", "sip:user:secret@pbx.example.com", 1),
		"port number":     strings.Replace(valid, `"5060"`, "5060", 1),
		"invalid port":    strings.Replace(valid, "5060", "65536", 1),
		"invalid expires": strings.Replace(valid, "300", "4294967296", 1),
		"nat without ip":  strings.Replace(valid, `"HQ"`, `"HQ","natSipPort":"5060"`, 1),
		"invalid nat":     strings.Replace(valid, `"HQ"`, `"HQ","natBindIp":"0.0.0.0"`, 1),
		"invalid path":    strings.Replace(valid, `"UDP"`, `"WS","wsPath":"/sip?token=secret"`, 1),
		"oversize":        strings.Repeat(" ", 1<<20) + "[]",
	} {
		t.Run(name, func(t *testing.T) {
			path := pbxCatalogPath(t)
			if _, err := SavePBXProfiles("default", "", "[]"); err != nil {
				t.Fatal(err)
			}
			if got, err := SavePBXProfiles("default", "[]", bad); err == nil || got != "" || strings.Contains(err.Error(), "secret") {
				t.Fatal("invalid profile accepted or exposed")
			}
			if data, err := os.ReadFile(path); err != nil || string(data) != "[]" {
				t.Fatalf("invalid write replaced the catalog: %v", err)
			}
		})
	}
}

func TestPBXProfilesRejectUnsafeStorage(t *testing.T) {
	path := pbxCatalogPath(t)
	for _, data := range []string{"", "[", `[{"authPassword":"secret"}]`} {
		if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
		if got, err := GetPBXProfiles("default"); err == nil || got != "" || strings.Contains(err.Error(), "secret") {
			t.Fatal("exposed a corrupt profile catalog")
		}
		if _, err := SavePBXProfiles("default", data, "[]"); err == nil {
			t.Fatal("overwrote a corrupt profile catalog")
		}
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(filepath.Dir(path), "another.json")
	if err := os.WriteFile(target, []byte("[]"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Base(target), path); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	if got, err := GetPBXProfiles("default"); err == nil || got != "" {
		t.Fatal("read profiles from a symlink")
	}
	if _, err := SavePBXProfiles("default", "[]", "["+pbxProfile+"]"); err == nil {
		t.Fatal("saved through a symlink")
	}
}
