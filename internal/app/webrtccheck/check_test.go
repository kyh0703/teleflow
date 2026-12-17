package webrtccheck

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRunRejectsInvalidChromiumOverride(t *testing.T) {
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name     string
		override string
	}{
		{"missing absolute path", filepath.Join(t.TempDir(), "missing-chromium")},
		{"name on PATH", filepath.Base(executable)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("PATH", filepath.Dir(executable))
			t.Setenv("CHROMIUM_BIN", tc.override)
			var diagnostics bytes.Buffer
			_, err := Run(t.Context(), &diagnostics)
			if !errors.Is(err, ErrChromiumUnavailable) || !strings.Contains(err.Error(), "CHROMIUM_BIN") {
				t.Fatalf("Run error = %v, want actionable Chromium override error", err)
			}
			if strings.Contains(err.Error(), tc.override) {
				t.Errorf("Run error exposes the Chromium override: %v", err)
			}
			if diagnostics.Len() != 0 {
				t.Errorf("Run wrote diagnostics for an invalid override: %q", diagnostics.String())
			}
		})
	}
}

func TestRunPropagatesContextErrors(t *testing.T) {
	t.Setenv("CHROMIUM_BIN", filepath.Join(t.TempDir(), "missing-chromium"))
	canceled, cancel := context.WithCancel(t.Context())
	cancel()
	expired, cancel := context.WithDeadline(t.Context(), time.Now().Add(-time.Second))
	defer cancel()

	for _, tc := range []struct {
		name string
		ctx  context.Context
		want error
	}{
		{"canceled", canceled, context.Canceled},
		{"deadline exceeded", expired, context.DeadlineExceeded},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Run(tc.ctx, nil)
			if !errors.Is(err, tc.want) {
				t.Errorf("Run error = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestRunWebRTCDiagnosticNamesSafeBrowserStages(t *testing.T) {
	for _, stage := range []string{"synthetic audio setup", "local PCMU offer", "same-host ICE gathering"} {
		t.Run(stage, func(t *testing.T) {
			err := (browserResult{ErrorStage: stage}).check()
			if err == nil || !strings.HasSuffix(err.Error(), stage) {
				t.Fatalf("diagnostic did not identify %q: %v", stage, err)
			}
		})
	}
	if err := (browserResult{ErrorStage: "fixture credential"}).check(); err == nil || strings.Contains(err.Error(), "fixture credential") {
		t.Fatal("unrecognized browser data must not appear in the diagnostic")
	}
}
