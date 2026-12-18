package main

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCheckWebRTCReportsUnavailableBrowserWithoutLicense(t *testing.T) {
	setTestProBuild(t)
	root := t.TempDir()
	t.Setenv("TELEFLOW_LICENSE_FILE", filepath.Join(root, "missing.tfl"))
	t.Setenv("CHROMIUM_BIN", filepath.Join(root, "private-browser-path"))
	t.Setenv("HOME", filepath.Join(root, "home"))
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(root, "config"))
	dir := filepath.Join(root, "results")
	var stdout, stderr bytes.Buffer
	code := newCLI(&stdout, &stderr).execute([]string{"check-webrtc", "--output-dir", dir})
	if code != 1 || !strings.Contains(stderr.String(), "CHROMIUM_BIN") {
		t.Fatalf("unavailable browser returned exit %d: %s", code, &stderr)
	}
	assertWebRTCFailureReports(t, dir, "browser_unavailable", "private-browser-path")
	for _, name := range []string{"home", "config"} {
		if _, err := os.Stat(filepath.Join(root, name)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("local check accessed configuration under %s: %v", name, err)
		}
	}
}

func TestCheckWebRTCRejectsExistingOutputBeforeLaunchingBrowser(t *testing.T) {
	root := t.TempDir()
	marker := filepath.Join(root, "browser-launched")
	browser := filepath.Join(root, "browser")
	if err := os.WriteFile(browser, []byte("#!/bin/sh\n: > \"$TELEFLOW_TEST_BROWSER_LAUNCHED\"\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CHROMIUM_BIN", browser)
	t.Setenv("TELEFLOW_TEST_BROWSER_LAUNCHED", marker)
	dir := t.TempDir()
	previous := filepath.Join(dir, "webrtc.json")
	if err := os.WriteFile(previous, []byte("previous run"), 0o600); err != nil {
		t.Fatal(err)
	}
	var stderr bytes.Buffer
	code := newCLI(&bytes.Buffer{}, &stderr).execute([]string{"check-webrtc", "--output-dir", dir})
	if code != 1 || !strings.Contains(stderr.String(), dir) {
		t.Fatalf("expected output directory rejection, got exit %d: %s", code, &stderr)
	}
	if _, err := os.Stat(marker); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("browser launched before rejecting the output directory: %v", err)
	}
	if data, err := os.ReadFile(previous); err != nil || string(data) != "previous run" {
		t.Errorf("previous report was changed: %q, %v", data, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "webrtc.xml")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("existing output directory was modified: %v", err)
	}
}

func TestCheckWebRTCRejectsInvalidArguments(t *testing.T) {
	root := t.TempDir()
	t.Setenv("CHROMIUM_BIN", filepath.Join(root, "missing"))
	dir := filepath.Join(root, "results")
	tests := []struct {
		name string
		args []string
		want string
	}{
		{"missing output directory", nil, "requires --output-dir"},
		{"empty output directory", []string{"--output-dir="}, "--output-dir requires"},
		{"missing output directory value", []string{"--output-dir", "--timeout=1s"}, "--output-dir requires"},
		{"zero timeout", []string{"--output-dir", dir, "--timeout=0s"}, "must be greater than 0"},
		{"negative timeout", []string{"--output-dir", dir, "--timeout", "-1s"}, "must be greater than 0"},
		{"missing timeout", []string{"--output-dir", dir, "--timeout"}, "--timeout requires a duration"},
		{"bad timeout", []string{"--output-dir", dir, "--timeout=30"}, "invalid --timeout duration"},
		{"positional target", []string{"--output-dir", dir, "example.test"}, "does not accept positional arguments"},
		{"target option", []string{"--output-dir", dir, "--target=example.test"}, "unknown flag --target"},
		{"saved database", []string{"--output-dir", dir, "--db", "examples.db"}, "--db is not valid for check-webrtc"},
		{"stdout JSON", []string{"--output-dir", dir, "--json"}, "--json is not valid for check-webrtc"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var stderr bytes.Buffer
			code := newCLI(&bytes.Buffer{}, &stderr).execute(append([]string{"check-webrtc"}, tt.args...))
			if code != 2 || !strings.Contains(stderr.String(), tt.want) {
				t.Errorf("expected usage error about %q, got exit %d: %s", tt.want, code, &stderr)
			}
			if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
				t.Errorf("invalid invocation created an output directory: %v", err)
			}
		})
	}
}

func TestCheckWebRTCHelpAndTimeoutParsing(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code := newCLI(&stdout, &stderr).execute([]string{"check-webrtc", "--help"})
	if code != 0 || !strings.Contains(stdout.String(), "teleflow check-webrtc --output-dir new-directory [--timeout 30s]") {
		t.Errorf("expected WebRTC usage, got exit %d: %s%s", code, &stdout, &stderr)
	}
	for _, tt := range []struct {
		args []string
		want time.Duration
	}{
		{[]string{"--output-dir", "reports"}, 30 * time.Second},
		{[]string{"--timeout=150ms", "--output-dir=reports"}, 150 * time.Millisecond},
	} {
		cfg, err := parseCommand(append([]string{"check-webrtc"}, tt.args...))
		if err != nil || cfg.outputDir != "reports" || cfg.timeout != tt.want {
			t.Errorf("parse %v: got output folder %q and timeout %v, error %v", tt.args, cfg.outputDir, cfg.timeout, err)
		}
	}
}

func TestCheckWebRTCReportsTimeoutAndInterruption(t *testing.T) {
	t.Setenv("CHROMIUM_BIN", filepath.Join(t.TempDir(), "missing"))
	expired, expire := context.WithDeadline(context.Background(), time.Unix(1, 0))
	defer expire()
	interrupted, interrupt := context.WithCancel(context.Background())
	interrupt()
	for _, tt := range []struct {
		reason string
		parent context.Context
		code   int
	}{
		{"timeout", expired, 124},
		{"interrupted", interrupted, 130},
	} {
		t.Run(tt.reason, func(t *testing.T) {
			dir := filepath.Join(t.TempDir(), "results")
			var stderr bytes.Buffer
			code := newCLI(&bytes.Buffer{}, &stderr).executeWebRTCCheck(tt.parent, commandConfig{outputDir: dir, timeout: time.Second})
			if code != tt.code {
				t.Errorf("expected exit %d, got %d: %s", tt.code, code, &stderr)
			}
			assertWebRTCFailureReports(t, dir, tt.reason, "")
		})
	}
}

func assertWebRTCFailureReports(t *testing.T, dir, reason, private string) {
	t.Helper()
	j, err := os.ReadFile(filepath.Join(dir, "webrtc.json"))
	if err != nil {
		t.Fatal(err)
	}
	x, err := os.ReadFile(filepath.Join(dir, "webrtc.xml"))
	if err != nil {
		t.Fatal(err)
	}
	if private != "" && (strings.Contains(string(j), private) || strings.Contains(string(x), private)) {
		t.Error("reports leaked a private diagnostic")
	}
	var report struct {
		Result   string          `json:"result"`
		Reason   string          `json:"reason"`
		Evidence json.RawMessage `json:"evidence"`
	}
	if err := json.Unmarshal(j, &report); err != nil {
		t.Fatalf("invalid JSON report: %v", err)
	}
	if report.Result != "FAIL" || report.Reason != reason || len(report.Evidence) != 0 {
		t.Errorf("expected a failure without evidence, got %s", j)
	}
	var suite struct {
		XMLName  xml.Name `xml:"testsuite"`
		Tests    int      `xml:"tests,attr"`
		Failures int      `xml:"failures,attr"`
		Cases    []struct {
			Failure *struct {
				Message string `xml:"message,attr"`
			} `xml:"failure"`
		} `xml:"testcase"`
	}
	if err := xml.Unmarshal(x, &suite); err != nil {
		t.Fatalf("invalid JUnit report: %v", err)
	}
	if suite.Tests != 1 || suite.Failures != 1 || len(suite.Cases) != 1 || suite.Cases[0].Failure == nil || suite.Cases[0].Failure.Message != reason {
		t.Errorf("expected a single JUnit failure with reason %q, got %s", reason, x)
	}
}
