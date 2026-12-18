package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCheckWebRTCGatewayRejectsConflictingInputs(t *testing.T) {
	for _, args := range [][]string{
		{"check-webrtc", "--gateway", "--output-dir", "results"},
		{"check-webrtc", "--gateway", "one.json", "--gateway", "two.json", "--output-dir", "out"},
		{"run", "--gateway", "one.json", "id"},
		{"check", "--gateway", "one.json", "--output-dir", "out"},
	} {
		if _, err := parseCommand(args); err == nil {
			t.Errorf("accepted incompatible arguments %v", args)
		}
	}
}

func TestCheckWebRTCGatewayFailsClosedBeforeChrome(t *testing.T) {
	root := t.TempDir()
	t.Setenv("CHROMIUM_BIN", filepath.Join(root, "missing-chromium"))
	for _, name := range []string{"CALLER_PASSWORD", "CALLEE_PASSWORD", "TURN_USERNAME", "TURN_PASSWORD"} {
		t.Setenv("TELEFLOW_WEBRTC_"+name, "private-fixture-token")
	}
	const valid = `{"wssUrl":"wss://pbx.example.test:8089/ws","domain":"pbx.example.test","caller":"8101","callee":"8102","turnUrl":"turn:relay.example.test:3478?transport=udp"}`
	for _, tc := range []struct{ name, config, reason string }{
		{"valid requires browser", valid, "browser_unavailable"},
		{"insecure signaling", strings.Replace(valid, "wss:", "ws:", 1), "gateway_config"},
		{"inline secrets", strings.Replace(valid, "wss://", "wss://user:private-fixture-token@", 1), "gateway_config"},
		{"same extension", strings.Replace(valid, "8102", "8101", 1), "gateway_config"},
		{"invalid relay", strings.Replace(valid, "turn:", "stun:", 1), "gateway_config"},
		{"duplicate field", `{"caller":"8103",` + valid[1:], "gateway_config"},
		{"unexpected credentials", `{"password":"private-fixture-token",` + valid[1:], "gateway_config"},
		{"no certificate override for a remote site", `{"gatewaySpki":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",` + valid[1:], "gateway_config"},
		{"invalid SIP identity", strings.Replace(valid, "8101", `8101\r\nRoute: injected`, 1), "gateway_config"},
		{"missing secret", valid, "gateway_config"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if tc.name == "missing secret" {
				t.Setenv("TELEFLOW_WEBRTC_CALLER_PASSWORD", "")
			}
			dir := t.TempDir()
			config, out := filepath.Join(dir, "gateway.json"), filepath.Join(dir, "out")
			if err := os.WriteFile(config, []byte(tc.config), 0600); err != nil {
				t.Fatal(err)
			}
			var stdout, stderr bytes.Buffer
			code := newCLI(&stdout, &stderr).execute([]string{"check-webrtc", "--gateway", config, "--output-dir", out})
			if code != exitFailure || strings.Contains(stdout.String()+stderr.String(), "private-fixture-token") {
				t.Fatalf("wrong exit or unsafe diagnostic: %d", code)
			}
			assertWebRTCFailureReports(t, out, tc.reason, "private-fixture-token")
		})
	}
}

func TestCheckWebRTCGatewayRequiresAuthorizedRun(t *testing.T) {
	setTestProBuild(t)
	root := t.TempDir()
	t.Setenv("TELEFLOW_LICENSE_FILE", filepath.Join(root, "missing.tfl"))
	var stderr bytes.Buffer
	out := filepath.Join(root, "reports")
	code := newCLI(&bytes.Buffer{}, &stderr).execute([]string{"check-webrtc", "--output-dir", out, "--gateway=unavailable.json"})
	if code != exitFailure || !strings.Contains(stderr.String(), "TeleFlow Pro license") {
		t.Fatalf("external check should require authorization before configuration: %d, %s", code, &stderr)
	}
	assertBundleOutputAbsent(t, out)
}
