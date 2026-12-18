package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	wailsevents "teleflow/internal/adapters/wails/eventemitter"
	"teleflow/internal/core/execution/compiler"
)

func captureFile(t *testing.T, audio bool) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "inbound.pcap")
	data := []byte{0xd4, 0xc3, 0xb2, 0xa1, 2, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0, 101, 0, 0, 0}
	for i, start := range []string{"INVITE sip:201@pbx.invalid SIP/2.0", "SIP/2.0 180 Ringing", "SIP/2.0 200 OK", "ACK sip:201@pbx.invalid SIP/2.0", "BYE sip:201@pbx.invalid SIP/2.0", "SIP/2.0 200 OK"} {
		to := ";tag=receiver"
		if i == 0 {
			to = ""
		}
		cseq := []string{"1 INVITE", "1 INVITE", "1 INVITE", "1 ACK", "2 BYE", "2 BYE"}[i]
		src, dst := netip.MustParseAddr("192.0.2.1"), netip.MustParseAddr("192.0.2.2")
		if i == 1 || i == 2 || i == 5 {
			src, dst = dst, src
		}
		body := ""
		if audio && (i == 0 || i == 2) {
			body = fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 %s\r\ns=-\r\nc=IN IP4 %s\r\nt=0 0\r\nm=audio 6000 RTP/AVP 0\r\n", src, src)
		}
		signal := fmt.Sprintf("%s\r\nVia: SIP/2.0/UDP host;branch=z9hG4bK-test\r\nFrom: <sip:private@pbx.invalid>;tag=caller\r\nTo: <sip:201@pbx.invalid>%s\r\nCall-ID: original-call-id\r\nCSeq: %s\r\nAuthorization: Digest response=private-token\r\nContent-Type: application/sdp\r\nContent-Length: %d\r\n\r\n%s", start, to, cseq, len(body), body)
		pkt := make([]byte, 28)
		pkt[0], pkt[8], pkt[9] = 0x45, 64, 17
		copy(pkt[12:], src.AsSlice())
		copy(pkt[16:], dst.AsSlice())
		binary.BigEndian.PutUint16(pkt[2:], uint16(28+len(signal)))
		binary.BigEndian.PutUint16(pkt[20:], 5091)
		binary.BigEndian.PutUint16(pkt[22:], 5091)
		binary.BigEndian.PutUint16(pkt[24:], uint16(8+len(signal)))
		pkt = append(pkt, signal...)
		for _, n := range []uint32{1700000000, uint32(i * 100000), uint32(len(pkt)), uint32(len(pkt))} {
			data = binary.LittleEndian.AppendUint32(data, n)
		}
		data = append(data, pkt...)
		if audio && i == 3 {
			rtp := []byte{128, 0, 0, 1, 0, 0, 0, 0, 1, 2, 3, 4, 0x80, 0}
			pkt = append(pkt[:28], rtp...)
			binary.BigEndian.PutUint16(pkt[2:], uint16(len(pkt)))
			binary.BigEndian.PutUint16(pkt[20:], 6000)
			binary.BigEndian.PutUint16(pkt[22:], 6000)
			binary.BigEndian.PutUint16(pkt[24:], uint16(8+len(rtp)))
			for _, n := range []uint32{1700000000, 350000, uint32(len(pkt)), uint32(len(pkt))} {
				data = binary.LittleEndian.AppendUint32(data, n)
			}
			data = append(data, pkt...)
		}
	}
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestPCAPSelectionCreatesOnlyThePreviewedLocalFlow(t *testing.T) {
	repo, err := scenariosqlite.NewRepository(filepath.Join(t.TempDir(), "scenarios.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	a := App{ctx: t.Context(), scenarioRepo: repo}
	path := captureFile(t, false)
	old, err := a.previewPCAP(path)
	if err != nil {
		t.Fatal(err)
	}
	preview, err := a.previewPCAP(path)
	if err != nil || preview.Name != "inbound.pcap" || len(preview.Calls) != 1 || preview.Calls[0].Blocked != "" || preview.Calls[0].DurationMS != 500 {
		t.Fatalf("bad preview: %+v %v", preview, err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		token string
		index int
		name  string
	}{{old.Token, 0, "Old"}, {preview.Token, -1, "Bad index"}, {preview.Token, 1, "Overflow"}, {preview.Token, 0, "  "}} {
		if _, err := a.CreatePCAPScenario(tc.token, tc.index, tc.name, false); err == nil {
			t.Fatalf("accepted invalid selection: %+v", tc)
		}
	}
	id, err := a.CreatePCAPScenario(preview.Token, 0, "  Replay  ", true)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.CreatePCAPScenario(preview.Token, 0, "Duplicate", false); err == nil {
		t.Fatal("selection already committed")
	}
	list, err := repo.ListScenarios(t.Context(), "default")
	if err != nil || len(list) != 1 || list[0].Name != "Replay" {
		t.Fatalf("unexpected saved scenarios: %+v %v", list, err)
	}
	item, err := repo.LoadScenario(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"pbx.invalid", "192.0.2.", "original-call-id", "private", "inbound.pcap"} {
		if strings.Contains(item.FlowData, value) {
			t.Fatalf("saved capture data %q", value)
		}
	}
	graph, err := compiler.ParseScenario(item.FlowData)
	if err != nil || graph.ValidateLocalOnly() != nil || !strings.Contains(item.FlowData, `"command":"Ringing"`) {
		t.Fatalf("not a runnable local ringing call: %v", err)
	}
}

func TestPCAPAudioIsScopedToSelection(t *testing.T) {
	home := t.TempDir()
	for _, key := range []string{"HOME", "XDG_CONFIG_HOME", "AppData"} {
		t.Setenv(key, home)
	}
	a := App{ctx: t.Context(), recordings: &wailsevents.Recordings{}}
	t.Cleanup(a.closePCAP)
	path := captureFile(t, true)
	for _, action := range []string{"replace", "release", "shutdown"} {
		p, err := a.previewPCAP(path)
		if err != nil {
			t.Fatal(err)
		}
		track, err := a.PCAPAudio(p.Token, 0)
		if err != nil || !strings.HasPrefix(track.URL, "/call-audio/") {
			t.Fatalf("no recording: %+v, %v", track, err)
		}
		exposed, err := json.Marshal([]any{p, track})
		if err != nil || bytes.Contains(exposed, []byte(home)) || bytes.Contains(exposed, []byte(filepath.Dir(path))) || bytes.Contains(exposed, []byte("private-token")) {
			t.Fatalf("unsafe renderer data: %s (%v)", exposed, err)
		}
		var mono bytes.Buffer
		a.ReleasePCAP("old")
		if err := a.recordings.WriteWAV(track.URL, "tx", &mono); err != nil || mono.Len() != 48 || int16(binary.LittleEndian.Uint16(mono.Bytes()[44:])) != 32124 {
			t.Fatalf("cannot export the captured channel, length=%d, err=%v", mono.Len(), err)
		}
		temp := a.captureSelection.wav
		switch action {
		case "replace":
			if _, err := a.previewPCAP(captureFile(t, false)); err != nil {
				t.Fatal(err)
			}
		case "release":
			a.ReleasePCAP(p.Token)
		case "shutdown":
			a.closePCAP()
		}
		if _, err := a.PCAPAudio(p.Token, 0); err == nil {
			t.Fatal("expired selection still plays")
		}
		if _, err := os.Stat(temp); !os.IsNotExist(err) || a.recordings.WriteWAV(track.URL, "stereo", &mono) == nil {
			t.Fatalf("%s left a recording available: %v", action, err)
		}
	}
}

func TestPCAPAudioRejectsChangedSource(t *testing.T) {
	a := App{ctx: t.Context(), recordings: &wailsevents.Recordings{}}
	t.Cleanup(a.closePCAP)
	path := captureFile(t, true)
	p, err := a.previewPCAP(path)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	data[bytes.Index(data, []byte("private-token"))] = 'P'
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := a.PCAPAudio(p.Token, 0); err == nil || !strings.Contains(err.Error(), "stale") || strings.Contains(err.Error(), path) {
		t.Fatalf("wrong error for changed source: %v", err)
	}
}

func TestPCAPRejectsInvalidFilesBeforeImport(t *testing.T) {
	a := App{ctx: t.Context()}
	dir := t.TempDir()
	path := filepath.Join(dir, "secret.pcapng")
	if err := os.WriteFile(path, []byte("not a packet capture"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{dir, path, path + ".missing"} {
		if _, err := a.previewPCAP(file); err == nil || strings.Contains(err.Error(), dir) {
			t.Fatalf("did not safely reject invalid file, got %v", err)
		}
	}
	if err := os.Truncate(path, 128<<20+1); err != nil {
		t.Fatal(err)
	}
	if _, err := a.previewPCAP(path); err == nil || !strings.Contains(err.Error(), "too-large") {
		t.Fatalf("file bound: %v", err)
	}
}
