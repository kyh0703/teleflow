package binding

import (
	"archive/zip"
	"encoding/binary"
	"encoding/xml"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	logsqlite "teleflow/internal/adapters/sqlite/runlog"
	"teleflow/internal/adapters/wails/eventemitter"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/runlog"
	"teleflow/internal/core/execution/rtpquality"
)

func incidentFixture(t *testing.T) (*LogBinding, *logsqlite.Store, string) {
	t.Helper()
	home := t.TempDir()
	for _, name := range []string{"HOME", "XDG_CONFIG_HOME", "AppData"} {
		t.Setenv(name, home)
	}
	config, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(config, "teleflow")
	if err := os.MkdirAll(filepath.Join(dir, "recordings"), 0700); err != nil {
		t.Fatal(err)
	}
	store, err := logsqlite.Open(filepath.Join(dir, "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	return NewLogBinding(runlog.NewService(store), &eventemitter.Recordings{}), store, dir
}

func incidentFiles(t *testing.T, path string) map[string]string {
	t.Helper()
	archive, err := zip.OpenReader(path)
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	files := make(map[string]string)
	for _, file := range archive.File {
		if !filepath.IsLocal(file.Name) || strings.ContainsAny(file.Name, `\:`) {
			t.Fatalf("nonlocal ZIP path %q", file.Name)
		}
		r, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasSuffix(file.Name, ".svg") {
			var svg struct{ XMLName xml.Name `xml:"svg"` }
			if err := xml.Unmarshal(body, &svg); err != nil {
				t.Fatal(err)
			}
		}
		files[file.Name] = string(body)
	}
	return files
}

func TestIncidentBundleExportsStoredWireEvidence(t *testing.T) {
	b, store, dir := incidentFixture(t)
	start := time.Now().UnixMilli()
	run := runlog.Run{ID: "target", Kind: "test", ScenarioName: "<script>desk</script>", StartedAt: start, Outcome: "running"}
	store.Start(run)
	store.Start(runlog.Run{ID: "other", Kind: "test", StartedAt: start, Outcome: "running"})
	store.Append(runlog.Entry{RunID: "other", Event: runlog.Event{Kind: "instance-state", Sequence: 1, Message: "private-other-run"}})
	seq := int64(0)
	add := func(kind string, data map[string]any) {
		seq++
		data["timestamp"], data["sequence"], data["instanceId"] = start+seq*100, seq, "4000"
		e, ok := runlog.FromPayload(run.ID, "scenario:"+kind, data)
		if !ok {
			t.Fatalf("unexpected event %q", kind)
		}
		store.Append(e)
	}
	wire := func(msg map[string]any) {
		add("action-log", map[string]any{"source": "sip", "sipMessage": msg})
	}
	wire(map[string]any{"direction": "sent", "method": "REGISTER", "callId": "reg", "raw": "REGISTER sip:pbx SIP/2.0\r\nProxy-Authorization: private-auth\r\n\tprivate-folded\r\nX-Auth-Token: Bearer private-bearer\r\n\tprivate-continuation\r\n\r\n"})
	wire(map[string]any{"direction": "received", "method": "REGISTER", "responseCode": 200, "callId": "reg"})
	add("registrar", map[string]any{"role": "secondary", "host": "192.0.2.2", "port": 5060, "status": "registered", "active": true, "reason": "failover"})
	wire(map[string]any{"direction": "sent", "method": "INVITE", "routeKind": "pbx", "to": "5000", "callId": "wire<desk>", "audioCodecs": "PCMA,PCMU", "raw": "INVITE sip:5000:private-password@pbx SIP/2.0\r\nAuthentication-Info: nextnonce=private-nonce\r\n\tprivate-next\r\nCookie: private-cookie\r\nX-API-Key: private-key\r\nContact: <sip:100@pbx;token=private-uri>\r\nContent-Type: application/sdp\r\n\r\nv=0\r\nm=audio 4000 RTP/AVP 8 0\r\na=ice-pwd:private-ice\r\na=key-mgmt:private-mikey\r\nk=clear:private-clear\r\na=crypto:1 AES inline:private-sdes\r\n"})
	wire(map[string]any{"direction": "received", "method": "INVITE", "responseCode": 200, "callId": "wire<desk>"})
	add("action-log", map[string]any{"source": "action", "negotiatedAudio": map[string]any{"codec": "PCMU", "clockRate": 8000, "txPayload": 0, "rxPayload": 0, "callId": "wire<desk>"}})
	wire(map[string]any{"direction": "received", "method": "BYE", "callId": "wire<desk>", "reasonProtocol": "Q.850", "reasonCause": 16, "reasonText": "Normal clearing <script>alert(1)</script>"})
	wire(map[string]any{"direction": "sent", "method": "BYE", "responseCode": 200, "callId": "wire<desk>"})
	for i, jitter := range []float64{1.25, 13.75} {
		store.Append(runlog.Entry{RunID: run.ID, Event: runlog.Event{Kind: "rtp-trend", Timestamp: start + int64(500+i*50), InstanceID: "4000"}, SIPCallID: "wire<desk>", RTP: &rtpquality.Sample{ExpectedForLoss: 100, Received: 98, Lost: 2, JitterMS: &jitter, MOS: new(3.7)}})
	}
	run.Outcome, run.FinishedAt, run.Error = "failed", start+1000, "access_token=private-error"
	store.Finish(run, testhistory.Verdict{Execution: "completed", Checks: []sipcheck.Check{{Method: "INVITE", Code: 200, ObservedCodes: []int{488}}}})
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "incident.zip")
	if err := b.saveIncidentBundle(path, run.ID, nil, "", "en"); err != nil {
		t.Fatal(err)
	}
	files := incidentFiles(t, path)
	for name, contents := range files {
		if strings.Contains(contents, "private-") || strings.Contains(contents, dir) || strings.Contains(contents, "<script>") {
			t.Errorf("unmasked or unsafe content in %q", name)
		}
		if !strings.Contains(files["index.html"], `="`+name+`"`) && name != "index.html" {
			t.Errorf("unreachable offline artifact: %q", name)
		}
	}
	for name, details := range map[string][]string{
		"index.html": {"&lt;script&gt;desk&lt;/script&gt;", "secondary 192.0.2.2:5060", "failover", "REGISTER", "PCMU/8000", "PCMA,PCMU", "Q.850", "16", "Normal clearing", "BYE", "488", "SDP", "Content-Security-Policy"},
		"flow.svg": {"<line", "REGISTER", "INVITE", "BYE", "wire&lt;desk&gt;", "PBX", "4000"},
		"sip.txt": {"REGISTER sip:pbx", "INVITE sip:5000:", "[redacted]", "m=audio 4000"},
		"sdp.txt": {"v=0", "m=audio 4000 RTP/AVP 8 0"},
		"rtp-1.svg": {"<path", "1.25", "13.75", "MOS", "3.7"},
	} {
		for _, want := range details {
			if !strings.Contains(files[name], want) {
				t.Errorf("%s lacks %q", name, want)
			}
		}
	}
}

func TestIncidentBundleWithoutRawSeparatesChallengeRetriesFromFailures(t *testing.T) {
	b, store, dir := incidentFixture(t)
	if _, err := store.SetRetention(t.Context(), runlog.Retention{Days: 7, MaxBytes: 64 << 20}); err != nil {
		t.Fatal(err)
	}
	start := time.Now().UnixMilli()
	run := runlog.Run{ID: "no-raw", Kind: "run", StartedAt: start, Outcome: "running"}
	store.Start(run)
	var seq int64
	wire := func(call, direction, method string, code, cseq int) {
		seq++
		msg := map[string]any{"direction": direction, "method": method, "callId": call, "cseq": cseq, "responseCode": code}
		store.Append(runlog.Entry{RunID: run.ID, SIPCallID: call, Raw: "private-not-recorded",
			Event: runlog.Event{Kind: "sip", Source: "sip", Sequence: seq, Timestamp: start + seq*600, InstanceID: "caller", SIPMessage: msg}})
	}
	wire("registered", "received", "REGISTER", 401, 1)
	wire("registered", "received", "REGISTER", 401, 2)
	wire("registered", "received", "REGISTER", 200, 3)
	wire("retry", "received", "REGISTER", 407, 1)
	wire("retry", "received", "REGISTER", 407, 1)
	wire("unresolved", "received", "REGISTER", 401, 1)
	wire("unresolved", "received", "REGISTER", 401, 2)
	for i := range 50 {
		wire("health", "sent", "OPTIONS", 0, i+1)
	}
	wire("last-call", "sent", "INVITE", 0, 1)
	wire("last-call", "received", "INVITE", 486, 1)
	run.Outcome, run.FinishedAt = "failed", start+seq*600
	store.Finish(run, nil)
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "metadata.zip")
	if err := b.saveIncidentBundle(path, run.ID, nil, "", "en"); err != nil {
		t.Fatal(err)
	}
	files := incidentFiles(t, path)
	var flow string
	for name, body := range files {
		if strings.HasSuffix(name, ".txt") || strings.Contains(body, "private-not-recorded") {
			t.Fatalf("fabricated raw SIP artifact: %s", name)
		}
		if strings.HasSuffix(name, ".svg") {
			flow += body
		}
	}
	if !strings.Contains(flow, "486 INVITE") || !strings.Contains(files["index.html"], "Raw SIP unavailable") {
		t.Fatal("lost the final SIP exchange or its capture status")
	}
	_, section, _ := strings.Cut(files["index.html"], `id="diagnosis"`)
	diagnosis, _, _ := strings.Cut(section, "</section>")
	if strings.Contains(diagnosis, "registered") || strings.Contains(diagnosis, "retry") ||
		!strings.Contains(diagnosis, "unresolved") || !strings.Contains(diagnosis, "busy") {
		t.Errorf("unexpected diagnosis: %s", diagnosis)
	}
}

func TestIncidentBundleAttachmentConsentAndRunScope(t *testing.T) {
	b, store, dir := incidentFixture(t)
	now := time.Now().UnixMilli()
	wav := []byte("RIFF\x28\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x02\x00\x40\x1f\x00\x00\x00\x7d\x00\x00\x04\x00\x10\x00data\x04\x00\x00\x00ABCD")
	for _, id := range []string{"target", "other"} {
		run := runlog.Run{ID: id, Kind: "run", StartedAt: now, Outcome: "running"}
		store.Start(run)
		for _, n := range map[string][]string{"target": {"1", "2"}, "other": {"3"}}[id] {
			path := filepath.Join(dir, "recordings", "call-"+n+".wav")
			wav[len(wav)-1] = n[0]
			if err := os.WriteFile(path, wav, 0600); err != nil {
				t.Fatal(err)
			}
			store.Append(runlog.Entry{RunID: id, Recording: &runlog.Recording{ID: n, SIPCallID: "speaker-" + n, InstanceID: "a", StartedAt: now, Path: path}})
		}
		run.Outcome, run.FinishedAt = "completed", now+1
		store.Finish(run, nil)
	}
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	capture := make([]byte, 24)
	binary.LittleEndian.PutUint32(capture, 0xa1b2c3d4)
	capture[4], capture[6] = 2, 4
	capPath := filepath.Join(dir, "private-name.pcap")
	if err := os.WriteFile(capPath, capture, 0600); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "masked.zip")
	if err := b.saveIncidentBundle(path, "target", nil, "", "ko"); err != nil {
		t.Fatal(err)
	}
	for name, contents := range incidentFiles(t, path) {
		if strings.HasSuffix(name, ".wav") || strings.Contains(name, "pcap") || strings.Contains(contents, "speaker-") {
			t.Fatalf("attachment exported by default: %s", name)
		}
	}
	withMedia := filepath.Join(dir, "with-media.zip")
	if err := b.saveIncidentBundle(withMedia, "target", []string{"2"}, capPath, "en"); err != nil {
		t.Fatal(err)
	}
	files := incidentFiles(t, withMedia)
	wav[len(wav)-1] = '2'
	if files["recording-1.wav"] != string(wav) || files["capture.pcap"] != string(capture) || !strings.Contains(files["index.html"], "speaker-2") {
		t.Fatal("missing selected attachment or incorrect contents")
	}
	for name, contents := range files {
		if strings.Contains(contents, "speaker-1") || strings.Contains(contents, "private-name") || strings.HasSuffix(name, ".wav") && name != "recording-1.wav" {
			t.Fatalf("unrequested data exported in %q", name)
		}
	}
	for _, tc := range []struct {
		name string
		ids  []string
		pcap string
	}{
		{"different-run", []string{"3"}, ""},
		{"path-as-id", []string{capPath}, ""},
		{"not-pcap", nil, filepath.Join(dir, "recordings", "call-1.wav")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			bad := filepath.Join(dir, tc.name+".zip")
			if err := b.saveIncidentBundle(bad, "target", tc.ids, tc.pcap, "en"); err == nil {
				t.Fatal("accepted invalid attachment")
			}
			if _, err := os.Stat(bad); !errors.Is(err, os.ErrNotExist) {
				t.Fatal("partial archive left behind")
			}
		})
	}
}
