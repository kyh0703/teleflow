package pcap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"teleflow/internal/app/pcapimport"
)

func sipFrame(id, method string, code int, body string) []byte {
	start, tag := method+" sip:alice:private-key@hidden.invalid SIP/2.0", ""
	if code > 0 {
		start, tag = fmt.Sprintf("SIP/2.0 %d OK", code), ";tag=two"
	}
	raw := fmt.Sprintf("%s\r\nVia: SIP/2.0/UDP 192.0.2.1:9000;branch=z9hG4bK-one\r\nFrom: <sip:alice@hidden.invalid>;tag=one\r\nTo: <sip:bob@hidden.invalid>%s\r\nCall-ID: %s\r\nCSeq: 1 %s\r\nProxy-Authorization: Digest username=alice,\r\n response=private-key\r\nX-Token: private-key\r\nContent-Type: application/sdp\r\nContent-Length: %d\r\n\r\n%s", start, tag, id, method, len(body), body)
	pkt := ipv4(17, datagram(raw))
	if code > 0 {
		reverseUDP(pkt)
	}
	return pkt
}

func reverseUDP(pkt []byte) {
	pkt[15], pkt[19] = pkt[19], pkt[15]
	pkt[20], pkt[22] = pkt[22], pkt[20]
	pkt[21], pkt[23] = pkt[23], pkt[21]
}

func description(octet int, profile, formats string) string {
	return fmt.Sprintf("v=0\r\no=- 12 12 IN IP4 192.0.2.%d\r\ns=-\r\nc=IN IP4 192.0.2.%d\r\nt=0 0\r\nm=audio %d %s %s\r\na=sendrecv\r\n", octet, octet, 4000+octet, profile, formats)
}

func analyzeCapture(t *testing.T, data []byte) pcapimport.Preview {
	t.Helper()
	var a pcapimport.Analyzer
	stats, err := Decode(t.Context(), bytes.NewReader(data), a.Observe)
	if err != nil {
		t.Fatal(err)
	}
	preview, err := a.Preview(stats)
	if err != nil {
		t.Fatal(err)
	}
	return preview
}

func TestImportChronologicalMaskedFlow(t *testing.T) {
	le := binary.LittleEndian
	head := slices.Concat(ngSection(le), ngBlock(le, 1, []byte{101, 0, 0, 0, 0, 0, 0, 0}))
	registration := ngPacket(le, 0, 1_010_125, sipFrame("reg", "REGISTER", 0, ""))
	p := analyzeCapture(t, slices.Concat(head, registration))
	if len(p.Calls) != 0 || p.Messages != 1 {
		t.Fatalf("REGISTER-only capture became a scenario: %+v", p)
	}
	sdp := description(1, "RTP/SAVP", "0 8") + "a=ice-pwd:private-key\r\na=ice-ufrag:private-key\r\na=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:private-key\r\n"
	invite := sipFrame("blocked", "INVITE", 0, sdp)
	p = analyzeCapture(t, slices.Concat(head, registration,
		ngPacket(le, 0, 1_010_800, invite),
		ngPacket(le, 0, 1_010_450, sipFrame("other", "INVITE", 0, "")),
		ngPacket(le, 0, 1_011_000, sipFrame("reg", "REGISTER", 200, "")),
		ngPacket(le, 0, 1_011_000, invite),
		ngPacket(le, 0, 1_012_000, sipFrame("blocked", "REFER", 0, ""))))
	if len(p.Calls) != 2 || p.Calls[0].Blocked == "" || p.Calls[0].Duplicates != 1 || len(p.Flow) != 6 || p.Messages != 6 {
		t.Fatalf("lost blocked or repeated signals: %+v", p)
	}
	for i, id := range []string{"reg", "other", "blocked", "reg", "blocked", "blocked"} {
		if p.Flow[i].CallID != id {
			t.Fatalf("flow[%d] = %s, want %s", i, p.Flow[i].CallID, id)
		}
	}
	if row := p.Flow[3]; row.TimestampMicros != 1_011_000 || row.Code != 200 || row.SourceAddr != "192.0.2.2:9001" || row.DestinationAddr != "192.0.2.1:9000" || row.Method != "REGISTER" {
		t.Fatalf("wrong wire evidence: %+v", row)
	}
	for _, want := range []string{"INVITE", "CSeq: 1 INVITE", "m=audio 4001 RTP/SAVP 0 8", "c=IN IP4 192.0.2.1", "[redacted]"} {
		if !strings.Contains(p.Flow[2].Raw, want) {
			t.Errorf("missing %q in masked message %q", want, p.Flow[2].Raw)
		}
	}
	data, err := json.Marshal(p)
	if err != nil || bytes.Contains(data, []byte("private-key")) || bytes.Contains(data, []byte("alice")) || bytes.Contains(data, []byte("hidden.invalid")) {
		t.Fatalf("capture returned private data: %s (%v)", data, err)
	}
}

func audioFrame(rx bool, pt byte, seq uint16, timestamp uint32, sample byte) []byte {
	b := make([]byte, 12, 172)
	b[0], b[1], b[11] = 128, pt, 1
	binary.BigEndian.PutUint16(b[2:], seq)
	binary.BigEndian.PutUint32(b[4:], timestamp)
	pkt := ipv4(17, datagram(string(append(b, bytes.Repeat([]byte{sample}, 160)...))))
	binary.BigEndian.PutUint16(pkt[20:], 4001)
	binary.BigEndian.PutUint16(pkt[22:], 4002)
	if rx {
		reverseUDP(pkt)
	}
	return pkt
}

func TestImportStereoG711WithLossAndReordering(t *testing.T) {
	le := binary.LittleEndian
	data := slices.Concat(ngSection(le), ngBlock(le, 1, []byte{101, 0, 0, 0, 0, 0, 0, 0}),
		ngPacket(le, 0, 1_000_000, sipFrame("call", "INVITE", 0, description(1, "RTP/AVP", "0 8"))),
		ngPacket(le, 0, 1_010_000, sipFrame("call", "INVITE", 200, description(2, "RTP/AVP", "0 8"))),
		ngPacket(le, 0, 1_100_000, audioFrame(false, 0, 65535, 0xffff_ff60, 0x80)),
		ngPacket(le, 0, 1_110_000, audioFrame(true, 8, 7, 800, 0x55)),
		ngPacket(le, 0, 1_120_000, audioFrame(true, 8, 7, 800, 0x55)),
		ngPacket(le, 0, 1_143_000, audioFrame(false, 0, 1, 160, 0x00)),
		ngPacket(le, 0, 1_148_000, audioFrame(true, 8, 9, 1120, 0xd5)),
		ngPacket(le, 0, 1_150_000, audioFrame(true, 8, 8, 960, 0x55)))
	p := analyzeCapture(t, data)
	if len(p.Calls) != 1 || p.Calls[0].Audio != "ready" || p.Calls[0].Blocked != "incomplete" {
		t.Fatalf("missing partial call audio: %+v", p)
	}
	a := pcapimport.NewPlaybackAnalyzer(0)
	if _, err := Decode(t.Context(), bytes.NewReader(data), a.Observe); err != nil {
		t.Fatal(err)
	}
	f, err := os.Create(filepath.Join(t.TempDir(), "test.wav"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	track, err := a.WriteWAV(f)
	if err != nil || track.StartedAt != 1100 || len(track.Gaps) != 1 {
		t.Fatalf("unexpected timing: %+v (%v)", track, err)
	}
	if g := track.Gaps[0]; g.Side != "tx" || g.At != 1120 || g.DurationMS != 20 || g.Seq != 0 || g.Count != 1 {
		t.Fatalf("incorrect loss marker: %+v", g)
	}
	wav, err := os.ReadFile(f.Name())
	if err != nil || len(wav) != 44+560*4 || string(wav[:4]) != "RIFF" || le.Uint16(wav[22:]) != 2 || le.Uint32(wav[24:]) != 8000 {
		t.Fatalf("unexpected WAV length=%d, err=%v", len(wav), err)
	}
	for _, want := range []struct{ sample, rx, tx int }{{0, 0, 32124}, {79, 0, 32124}, {80, -8, 32124}, {160, -8, 0}, {319, -8, 0}, {320, -8, -32124}, {400, 8, -32124}, {559, 8, 0}} {
		frame := wav[44+want.sample*4:]
		if rx, tx := int(int16(le.Uint16(frame))), int(int16(le.Uint16(frame[2:]))); rx != want.rx || tx != want.tx {
			t.Errorf("sample %d: RX=%d TX=%d, want %+v", want.sample, rx, tx, want)
		}
	}
}

func TestImportEarlyMediaNeedsAnUnambiguousOfferAndAnswer(t *testing.T) {
	descriptionFor := func(side int) string {
		return description(side, "RTP/AVP", "96") + "a=rtpmap:96 PCMA/8000/1\r\n"
	}
	frames := [][]byte{
		sipFrame("early", "INVITE", 0, descriptionFor(1)),
		sipFrame("early", "INVITE", 183, descriptionFor(2)),
		audioFrame(true, 96, 3, 1200, 0x55),
		sipFrame("early", "INVITE", 200, ""),
		audioFrame(true, 96, 4, 1360, 0xd5),
	}
	p := analyzeCapture(t, capture(binary.LittleEndian, 0xa1b2c3d4, 101, frames...))
	if len(p.Calls) != 1 || p.Calls[0].Audio != "ready" || p.Calls[0].RTPPackets != 2 {
		t.Fatalf("missing negotiated early media: %+v", p.Calls)
	}
	frames[3] = bytes.Replace(frames[3], []byte(";tag=two"), []byte(";tag=alt"), 1)
	p = analyzeCapture(t, capture(binary.LittleEndian, 0xa1b2c3d4, 101, frames...))
	if p.Calls[0].Audio != "ambiguous" {
		t.Fatal("forked responses reused the first dialog's audio")
	}
	if len(p.Flow) != 3 || p.Flow[1].Code != 183 || p.Flow[2].Code != 200 {
		t.Fatalf("unexpected SIP chronology: %+v", p.Flow)
	}
	early, final := p.Flow[1], p.Flow[2]
	if early.ToTag == "" || final.ToTag == "" || early.ToTag == final.ToTag || early.ToTag == "two" || early.FromTag != final.FromTag {
		t.Fatal("forked responses are indistinguishable or contain unmasked tags")
	}
}

func TestImportStopsBlockedCallAudioAtHangup(t *testing.T) {
	frames := [][]byte{
		sipFrame("transfer", "INVITE", 0, description(1, "RTP/AVP", "0")),
		sipFrame("transfer", "INVITE", 200, description(2, "RTP/AVP", "0")),
		sipFrame("transfer", "REFER", 0, ""),
		audioFrame(false, 0, 1, 1200, 0x80),
		sipFrame("transfer", "BYE", 0, ""),
		audioFrame(false, 0, 2, 1360, 0x00),
	}
	p := analyzeCapture(t, capture(binary.LittleEndian, 0xa1b2c3d4, 101, frames...))
	if len(p.Calls) != 1 || p.Calls[0].Blocked != "unsupported" || p.Calls[0].RTPPackets != 1 || p.Calls[0].Audio != "ready" {
		t.Fatalf("replay constraints or post-BYE packets changed captured audio: %+v", p.Calls)
	}
}

func TestImportRefusesUnprovenAudio(t *testing.T) {
	sdp := func(side int) string { return description(side, "RTP/AVP", "0") }
	other := audioFrame(false, 0, 0, 50, 0x80)
	other[39] = 2
	for _, tc := range []struct {
		name, offer, answer string
		more                [][]byte
	}{
		{"secure answer", sdp(1), description(2, "RTP/SAVP", "0"), nil},
		{"SDES on AVP", sdp(1) + "a=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:private-key\r\n", sdp(2), nil},
		{"DTLS on AVP", sdp(1), sdp(2) + "a=fingerprint:sha-256 00:11\r\n", nil},
		{"unnegotiated payload", sdp(1), description(2, "RTP/AVP", "8"), nil},
		{"static remapped", sdp(1), sdp(2) + "a=rtpmap:0 opus/48000/2\r\n", nil},
		{"missing answer", sdp(1), "", nil},
		{"new negotiation", sdp(1), sdp(2), [][]byte{sipFrame("call", "UPDATE", 0, description(1, "RTP/SAVP", "0"))}},
		{"changed answer", sdp(1), sdp(2), [][]byte{sipFrame("call", "INVITE", 200, description(2, "RTP/SAVP", "0"))}},
		{"competing stream", sdp(1), sdp(2), [][]byte{other}},
		{"multiple audio", sdp(1) + "m=audio 9000 RTP/AVP 0\r\n", sdp(2), nil},
		{"shared endpoints", sdp(1), sdp(2), [][]byte{sipFrame("overlap", "INVITE", 0, sdp(1)), sipFrame("overlap", "INVITE", 200, sdp(2))}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			frames := [][]byte{sipFrame("call", "INVITE", 0, tc.offer), sipFrame("call", "INVITE", 200, tc.answer)}
			frames = append(frames, tc.more...)
			frames = append(frames, audioFrame(false, 0, 1, 0, 0xff))
			p := analyzeCapture(t, capture(binary.LittleEndian, 0xa1b2c3d4, 101, frames...))
			for _, call := range p.Calls {
				if call.Audio == "ready" || call.Audio == "" {
					t.Fatalf("unexplained or unsafe playback: %+v", call)
				}
			}
		})
	}
}
