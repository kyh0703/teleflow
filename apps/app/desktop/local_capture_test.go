package main

import (
	"net/netip"
	"os"
	"path/filepath"
	"teleflow/internal/adapters/pcap"
	"teleflow/internal/config"
	"testing"
	"time"
)

func TestLocalPCAPReopensOwnSIPAndMedia(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("AppData", home)
	a := NewApp()
	a.ctx = t.Context()
	t.Cleanup(func() {
		if err := a.ServiceShutdown(); err != nil {
			t.Error(err)
		}
	})
	if _, err := a.StartLocalPCAP(15, true); err != nil {
		t.Fatal(err)
	}
	check := a.ListBuiltInChecks()[0]
	outcome, err := a.execution.RunMonitoredTest(check.ScenarioID, check.Expectations, "", "local-capture", nil)
	if err != nil || !outcome.Result.Passed {
		t.Fatalf("loopback failed %v: %+v", err, outcome.Result)
	}
	s := a.StopLocalPCAP()
	if s.Dropped != 0 || s.Error != "" {
		t.Fatalf("capture failed: %+v", s)
	}
	preview, err := a.PreviewSavedPCAP()
	if err != nil {
		t.Fatal(err)
	}
	if len(preview.Flow) < 4 || len(preview.Calls) == 0 || preview.Calls[0].RTPPackets == 0 || preview.Calls[0].Audio != "ready" {
		t.Fatalf("missing flow or media: %d signals, %+v", len(preview.Flow), preview.Calls)
	}
	if _, err := a.PCAPAudio(preview.Token, 0); err != nil {
		t.Fatal(err)
	}
	a.ReleasePCAP(preview.Token)
}

func TestLocalPCAPRequiresConsentAndStaysInWorkspace(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("AppData", home)
	a := &App{ctx: t.Context(), localPackets: &pcap.Recorder{}}
	if _, err := a.StartLocalPCAP(30, false); err == nil {
		t.Fatal("started without consent")
	}
	if _, err := a.StartLocalPCAP(601, true); err == nil {
		t.Fatal("ignored capture time limit")
	}
	s, err := a.StartLocalPCAP(60, true)
	if err != nil {
		t.Fatal(err)
	}
	defer a.StopLocalPCAP()
	if _, err := a.PreviewSavedPCAP(); err == nil {
		t.Fatal("opened a partial file")
	}
	a.localPackets.ObserveUDP(time.Now(), netip.MustParseAddrPort("127.0.0.1:15060"), netip.MustParseAddrPort("127.0.0.1:5060"), []byte("SIP"))
	if result := a.StopLocalPCAP(); result.Name != s.Name || result.Active || result.Packets != 1 {
		t.Fatalf("status %+v", result)
	}
	dir, err := config.WorkspaceDir()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "captures", s.Name)); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(dir, "captures"), filepath.Join(dir, "old")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(home, filepath.Join(dir, "captures")); err != nil {
		t.Skip(err)
	}
	if _, err := a.StartLocalPCAP(60, true); err == nil {
		t.Fatal("capture escaped through symlink")
	}
}
