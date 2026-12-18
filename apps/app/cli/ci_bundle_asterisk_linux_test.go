package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/app/execution/cibundle"
	"teleflow/internal/app/scenario/templates"
)

func TestCIBundleRunsSavedPBXScenarioOnWire(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_ASTERISK_CI_BUNDLE") != "1" {
		t.Skip("run with task test:sip:ci-bundle")
	}
	const password = "asterisk-bundle-fixture-only"
	const username = "bundle-ci"
	const secretDir = "desktop-local-media-path"
	author, runner := t.TempDir(), t.TempDir()
	desktopMedia := filepath.Join(author, secretDir)
	if err := os.Mkdir(desktopMedia, 0700); err != nil {
		t.Fatal(err)
	}
	audio, err := templates.PrepareBuiltInTone(desktopMedia)
	if err != nil {
		t.Fatal(err)
	}
	ciAudio, err := templates.PrepareBuiltInTone(runner)
	if err != nil {
		t.Fatal(err)
	}
	nodes := []map[string]any{
		{"id": "phone", "type": "phone", "data": map[string]any{"dn": "8864", "pbxHost": "127.0.0.1", "pbxPort": "5060", "pbxTransport": "UDP", "registerAuth": true, "authId": username, "authPassword": password, "codecs": []string{"PCMU"}}},
		{"id": "dial", "type": "command", "data": map[string]any{"command": "MakeCall", "number": "600"}},
		{"id": "connected", "type": "event", "data": map[string]any{"event": "Connected", "timeout": 3000}},
		{"id": "play", "type": "command", "data": map[string]any{"command": "PlayAudio", "filePath": audio, "measureRtp": true}},
		{"id": "bye", "type": "command", "data": map[string]any{"command": "Release"}},
	}
	edges := []map[string]string{
		{"id": "one", "source": "phone", "target": "dial"},
		{"id": "two", "source": "dial", "target": "connected"},
		{"id": "three", "source": "connected", "target": "play"},
		{"id": "four", "source": "play", "target": "bye"},
	}
	marshalFlow := func(t *testing.T) string {
		t.Helper()
		flow, err := json.Marshal(map[string]any{"nodes": nodes, "edges": edges})
		if err != nil {
			t.Fatal(err)
		}
		return string(flow)
	}
	dbPath := filepath.Join(author, "scenarios.db")
	repo, err := scenario.NewRepository(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := repo.CreateScenarioWithFlowData(t.Context(), "default", "Isolated Asterisk echo", marshalFlow(t))
	_ = repo.Close()
	if err != nil {
		t.Fatal(err)
	}
	const callRule = "CALL TX INVITE -> RX INVITE=200 -> TX ACK -> TX BYE -> RX BYE=200"
	const audioRule = "CALL TX INVITE -> RX INVITE=200 -> TX ACK -> RX AUDIO"
	const gate = "asr>=100,loss<=20"
	bundle, err := cibundle.Export(*saved, []string{"REGISTER=200", callRule, audioRule}, gate)
	if err != nil {
		t.Fatal(err)
	}
	var artifact bytes.Buffer
	if err := bundle.Write(&artifact); err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{password, username, secretDir} {
		if strings.Contains(artifact.String(), secret) {
			t.Fatal("CI bundle included original authoring credentials or paths")
		}
	}
	bundlePath := filepath.Join(runner, "sip-test.json")
	if err := os.WriteFile(bundlePath, artifact.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	for i, kind := range []string{"desktop", "ci"} {
		var stdout, stderr bytes.Buffer
		c := newCLI(&stdout, &stderr)
		var jsonLog string
		var args []string
		if i == 0 {
			jsonLog = filepath.Join(author, "original-report.json")
			args = []string{"run", saved.ID, "--db", dbPath, "--no-log-db", "--timeout", "10s", "--expect-response", "REGISTER=200", "--expect-call", strings.TrimPrefix(callRule, "CALL "), "--expect-call", strings.TrimPrefix(audioRule, "CALL "), "--gate", gate, "--report-json", jsonLog}
		} else {
			if err := os.Remove(audio); err != nil {
				t.Fatal(err)
			}
			if err := os.Remove(dbPath); err != nil {
				t.Fatal(err)
			}
			c.defaultDBPath = func() (string, error) { t.Fatal("bundle mode looked up default database"); return "", nil }
			t.Setenv("TELEFLOW_NODE_1_AUTH_USERNAME", username)
			t.Setenv("TELEFLOW_NODE_1_AUTH_PASSWORD", password)
			t.Setenv("TELEFLOW_NODE_4_AUDIO_FILE", ciAudio)
			dir := filepath.Join(runner, "reports")
			jsonLog = filepath.Join(dir, "sip-result.json")
			args = []string{"run", "--bundle", bundlePath, "--output-dir", dir, "--timeout", "10s"}
		}
		if code := c.execute(args); code != exitSuccess {
			t.Fatalf("%s run exited %d: %s\n%s", kind, code, stderr.String(), stdout.String())
		}
		data, err := os.ReadFile(jsonLog)
		if err != nil {
			t.Fatal(err)
		}
		var result runReport
		if err := json.Unmarshal(data, &result); err != nil || result.Result != "PASS" || len(result.CallChecks) != 2 ||
			len(result.CallChecks[1].Audio) != 1 || result.CallChecks[1].Audio[0].Audio.Status != "audible" {
			t.Fatalf("%s result did not prove audible RTP: %+v (%v)", kind, result.CallChecks, err)
		}
		if i == 1 {
			for _, file := range []string{"sip-result.html", "sip-result.xml", "sip-result.json"} {
				report, err := os.ReadFile(filepath.Join(runner, "reports", file))
				if err != nil || len(report) == 0 || bytes.Contains(report, []byte(password)) {
					t.Fatalf("missing report or credential leak in %s: %v", file, err)
				}
			}
			if strings.Contains(stdout.String()+stderr.String(), password) {
				t.Fatal("CI output contains the SIP password")
			}
		}
		t.Logf("%s SIP verdict: %s", kind, result.Result)
	}
	silentAudio := filepath.Join(runner, "silence.pcm")
	if err := os.WriteFile(silentAudio, make([]byte, 8000), 0600); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		number, media, status, reason, display string
		measure                                bool
	}{
		{"600", silentAudio, "silent", "only silent G.711 RTP received", "Silent", true},
		{"601", ciAudio, "no-rtp", "no G.711 RTP received", "No RTP", true},
		{"600", ciAudio, "not-measured", "not measured after answer", "Not measured", false},
	} {
		t.Run(tc.status, func(t *testing.T) {
			nodes[1]["data"].(map[string]any)["number"] = tc.number
			nodes[3]["data"].(map[string]any)["measureRtp"] = tc.measure
			fixture := *saved
			fixture.FlowData = marshalFlow(t)
			failed, err := cibundle.Export(fixture, []string{callRule, audioRule}, "")
			if err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(t.TempDir(), "test.json")
			var data bytes.Buffer
			if err := failed.Write(&data); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, data.Bytes(), 0600); err != nil {
				t.Fatal(err)
			}
			t.Setenv("TELEFLOW_NODE_1_AUTH_USERNAME", username)
			t.Setenv("TELEFLOW_NODE_1_AUTH_PASSWORD", password)
			t.Setenv("TELEFLOW_NODE_4_AUDIO_FILE", tc.media)
			var stdout, stderr bytes.Buffer
			dir := filepath.Join(runner, tc.status)
			if code := newCLI(&stdout, &stderr).execute([]string{"run", "--bundle", path, "--output-dir", dir, "--timeout", "8s"}); code != exitFailure {
				t.Fatalf("expected audio-only failure, got %d: %s\n%s", code, &stderr, &stdout)
			}
			raw, err := os.ReadFile(filepath.Join(dir, "sip-result.json"))
			if err != nil {
				t.Fatal(err)
			}
			var result runReport
			if err := json.Unmarshal(raw, &result); err != nil || len(result.CallChecks) != 2 || !result.CallChecks[0].Passed {
				t.Fatalf("the real SIP handshake and cleanup should pass: %s (%v)", raw, err)
			}
			check := result.CallChecks[1]
			if check.Passed || len(check.Audio) != 1 || check.Audio[0].Audio.Status != tc.status || len(check.Failures) != 1 ||
				check.Failures[0].CallID != check.Audio[0].CallID {
				t.Fatalf("expected audio failure attributed to the SIP dialog, got %+v", check)
			}
			for _, report := range []struct{ path, contains string }{{"sip-result.html", tc.display}, {"sip-result.xml", tc.reason}} {
				content, err := os.ReadFile(filepath.Join(dir, report.path))
				if err != nil || !bytes.Contains(content, []byte(check.Audio[0].CallID)) || !bytes.Contains(content, []byte(report.contains)) {
					t.Fatalf("%s lacks call ID and %q: %v", report.path, report.contains, err)
				}
			}
			t.Logf("SIP handshake PASS; receive audio %s (call %s)", tc.status, check.Audio[0].CallID)
		})
	}
}
