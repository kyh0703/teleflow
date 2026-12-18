package main

import (
	"bytes"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"teleflow/internal/app/execution/cibundle"
	"teleflow/internal/app/execution/testsuite"
	"teleflow/internal/app/scenario/templates"
)

func TestBundleSuiteRejectsUnsafeHandsetRunnerInputs(t *testing.T) {
	built, err := templates.Build(templates.Request{
		Name: "Handset", Kind: templates.WSIncoming, Extension: "100", WSPeerDN: "200", WSWebRTC: true,
		Transport: "WSS", LocalPort: 8443, WSPath: "/sip", TLSCertFile: "/desktop/cert.pem", TLSKeyFile: "/desktop/key.pem",
	}, 0)
	if err != nil {
		t.Fatal(err)
	}
	repo := memoryScenarioRepository{{ID: "handset", Name: built.Name, FlowData: built.FlowData}}
	dir, err := cibundle.WriteSuite(t.Context(), t.TempDir(), repo, []testsuite.Item{{ScenarioID: "handset", Expectations: []string{"INVITE=200"}}})
	if err != nil {
		t.Fatal(err)
	}
	const prefix = "TELEFLOW_CASE_CASE_01_NODE_1_"
	t.Setenv(prefix+"TLS_CERT_FILE", "/private/cert.pem")
	for _, tc := range []struct{ name, ip, key, want string }{
		{"missing key", "127.0.0.1", "", prefix + "TLS_KEY_FILE"},
		{"remote key", "127.0.0.1", "https://private.example/key", prefix + "TLS_KEY_FILE"},
		{"missing listener", "", "/private/key.pem", prefix + "LOCAL_IP"},
		{"external listener", "192.0.2.20", "/private/key.pem", "resolve bundle"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(prefix+"LOCAL_IP", tc.ip)
			t.Setenv(prefix+"TLS_KEY_FILE", tc.key)
			cfg := commandConfig{suitePath: filepath.Join(dir, "suite.json"), outputDir: filepath.Join(t.TempDir(), "results"), timeout: 2 * time.Second}
			var stdout, stderr bytes.Buffer
			if code := newBundleTestCLI(t, &stdout, &stderr).executeBundleSuite(t.Context(), cfg); code != exitFailure {
				t.Fatalf("unsafe runner inputs returned exit %d", code)
			}
			report, junit := readBundleSuiteTestReports(t, cfg.outputDir)
			if len(report.Cases) != 1 || junit.Failures != 1 || !strings.Contains(report.Cases[0].Reason, tc.want) || strings.Contains(report.Cases[0].Reason, "private") || strings.Contains(report.Cases[0].Reason, "192.0.2.20") {
				t.Fatalf("expected a redacted case-scoped error for %s", tc.name)
			}
		})
	}
}
