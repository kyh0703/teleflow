package livecapture

import (
	"encoding/json"
	"net/netip"
	"strconv"
	"strings"
	"testing"
)

func captureSession() *session {
	return &session{address: netip.MustParseAddr("10.0.0.2"), sipPort: 5060, rtpStart: 12000, rtpEnd: 12099}
}

func signal(id, method string, seq, code int, tag, addr, media string) string {
	from, to, request, status := "10.0.0.2", "10.0.0.3", method, ""
	if code != 0 {
		from, to, request, status = to, from, "", strconv.Itoa(code)
	}
	version, direction := "", ""
	if media != "" {
		version, direction = "0", "sendrecv"
	}
	return strings.Join([]string{"1700000000.001", from, "", to, "", "5060", "5060", "", "", request, status, method, id,
		strconv.Itoa(seq), "", "", "", "550", "", "origin", tag, "z9hG4bK-" + strconv.Itoa(seq), version, addr, media, "", "", "", direction}, "\t")
}

func mediaPacket(reverse bool, port, pt, seq, ticks int, at string) string {
	from, to, src, dst := "10.0.0.2", "10.0.0.3", "12000", strconv.Itoa(port)
	if reverse {
		from, to, src, dst = to, from, dst, src
	}
	return strings.Join([]string{at, from, "", to, "", src, dst, "", "", "", "", "", "", "", "0xaaaa0001", strconv.Itoa(pt),
		strconv.Itoa(seq), "214", strconv.Itoa(ticks), "", "", "", "", "", "", "", "", "", ""}, "\t")
}

func negotiate(s *session, id string, seq, port int) {
	tag := ""
	if seq > 1 {
		tag = "remote"
	}
	s.record(signal(id, "INVITE", seq, 0, tag, "10.0.0.2", "audio 12000 RTP/AVP 0 101"))
	s.record(signal(id, "INVITE", seq, 200, "remote", "10.0.0.3", "audio "+strconv.Itoa(port)+" RTP/AVP 0 101"))
}

func TestLiveCaptureLinksOnlyNegotiatedAudioBothWays(t *testing.T) {
	s := captureSession()
	negotiate(s, "alpha", 1, 12002)
	negotiate(s, "alpha-2", 1, 12004)
	s.record(mediaPacket(false, 12002, 0, 1, 0, "1700000000.0105"))
	s.record(mediaPacket(true, 12002, 0, 10, 0, "1700000000.0105"))
	s.record(mediaPacket(false, 12004, 0, 1, 0, "1700000000.0105"))
	s.record(mediaPacket(false, 12006, 0, 2, 160, "1700000000.0305"))
	s.record(mediaPacket(false, 12002, 0, 3, 320, "1700000000.0585"))
	s.record(mediaPacket(true, 12002, 0, 11, 160, "1700000000.0305"))
	got := s.snapshot().RTP
	if len(got) != 4 || got[0].CallID != "alpha" || got[1].CallID != "alpha" || got[2].CallID != "alpha-2" || got[3].CallID != "" || got[3].Ambiguous {
		t.Fatalf("mixed separate SIP calls or assigned a packet from an unrelated port: %+v", got)
	}
	if got[0].LossPercent == nil || *got[0].LossPercent < 33.33 || *got[0].LossPercent > 33.34 || got[0].JitterMS == nil || *got[0].JitterMS != 0.5 ||
		got[1].LossPercent == nil || *got[1].LossPercent != 0 || got[1].JitterMS == nil || *got[1].JitterMS != 0 || got[2].LossPercent != nil || got[2].JitterMS != nil {
		t.Fatalf("directional quality must not be shared across SSRC reuse: %+v", got)
	}
}

func TestLiveCaptureDoesNotReassignHistoryOnCollisionOrReuse(t *testing.T) {
	s := captureSession()
	observe := func(seq int) { s.record(mediaPacket(false, 12002, 0, seq, 160*seq, "1700000001.10")) }
	negotiate(s, "first", 1, 12002)
	observe(1)
	negotiate(s, "second", 1, 12002)
	observe(2)
	s.record(signal("first", "BYE", 2, 0, "remote", "", ""))
	observe(3)
	s.record(signal("second", "BYE", 2, 0, "remote", "", ""))
	observe(4)
	negotiate(s, "third", 1, 12002)
	observe(5)
	got := s.snapshot().RTP
	if len(got) != 5 || got[0].CallID != "first" || got[1].CallID != "" || !got[1].Ambiguous || got[2].CallID != "second" || got[3].CallID != "" || got[3].Ambiguous || got[4].CallID != "third" {
		t.Fatalf("ambiguous stream or old port reuse was attached to the wrong call: %+v", got)
	}
	for i, stream := range got {
		if stream.StreamID != i+1 || stream.Packets != 1 || stream.LossPercent != nil {
			t.Fatalf("new binding inherited old counters: %+v", stream)
		}
	}
}

func TestLiveCaptureMatchesOfferAnswerTransactionAndRetiresStaleRoutes(t *testing.T) {
	s := captureSession()
	s.record(signal("call", "INVITE", 1, 0, "", "10.0.0.2", "audio 12000 RTP/AVP 0"))
	s.record(signal("call", "INVITE", 2, 200, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0"))
	s.record(mediaPacket(false, 12002, 0, 1, 0, "1700000001.0"))
	s.record(signal("call", "INVITE", 1, 183, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0"))
	s.record(mediaPacket(false, 12002, 0, 2, 160, "1700000001.02"))
	s.record(signal("call", "INVITE", 1, 200, "remote", "", ""))
	s.record(signal("call", "INVITE", 2, 0, "remote", "10.0.0.2", "audio 12004 RTP/AVP 0"))
	s.record(signal("call", "INVITE", 2, 488, "remote", "", ""))
	s.record(mediaPacket(false, 12002, 0, 3, 320, "1700000001.04"))
	negotiate(s, "call", 3, 12008)
	s.record(signal("call", "INVITE", 1, 200, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0"))
	s.record(mediaPacket(false, 12002, 0, 4, 480, "1700000001.06"))
	s.record(mediaPacket(false, 12008, 0, 5, 640, "1700000001.08"))
	negotiate(s, "call", 4, 0)
	s.record(mediaPacket(false, 12008, 0, 6, 800, "1700000001.10"))
	var linked, unlinked int
	for _, stream := range s.snapshot().RTP {
		if stream.CallID == "call" {
			linked += stream.Packets
		} else {
			unlinked += stream.Packets
		}
	}
	if linked != 3 || unlinked != 3 {
		t.Fatalf("early answer, rejection, re-INVITE, or port disable was mishandled: %+v", s.snapshot().RTP)
	}
}

func TestLiveCaptureOnlyBindsTheAnsweringDialog(t *testing.T) {
	s := captureSession()
	s.record(signal("fork", "INVITE", 1, 0, "", "10.0.0.2", "audio 12000 RTP/AVP 0"))
	wrong := signal("fork", "INVITE", 1, 200, "wrong", "10.0.0.3", "audio 12002 RTP/AVP 0")
	s.record(strings.Replace(wrong, "z9hG4bK-1", "different-branch", 1))
	s.record(mediaPacket(false, 12002, 0, 1, 0, "1700000001.01"))
	s.record(signal("fork", "INVITE", 1, 183, "one", "10.0.0.3", "audio 12002 RTP/AVP 0"))
	s.record(signal("fork", "INVITE", 1, 200, "two", "10.0.0.3", "audio 12004 RTP/AVP 0"))
	s.record(signal("fork", "INVITE", 1, 487, "one", "", ""))
	s.record(mediaPacket(true, 12002, 0, 2, 160, "1700000001.03"))
	s.record(mediaPacket(true, 12004, 0, 3, 320, "1700000001.05"))
	s.record(signal("fork", "UPDATE", 2, 0, "two", "10.0.0.2", "audio 12000 RTP/AVP 0"))
	s.record(signal("fork", "UPDATE", 2, 200, "two", "192.0.2.45|10.0.0.3", "audio 12008 RTP/AVP 0"))
	s.record(mediaPacket(false, 12004, 0, 4, 480, "1700000001.07"))
	s.record(mediaPacket(false, 12008, 0, 5, 640, "1700000001.09"))
	got := s.snapshot().RTP
	if len(got) != 5 || got[0].CallID != "" || got[1].CallID != "" || got[2].CallID != "fork" || got[3].CallID != "" || got[4].CallID != "fork" {
		t.Fatalf("wrong branch, failed fork, or media-level SDP override: %+v", got)
	}
}

func TestLiveCaptureDoesNotInventLossForPayloadChanges(t *testing.T) {
	s := captureSession()
	negotiate(s, "ivr", 1, 12002)
	s.record(mediaPacket(false, 12002, 0, 65534, 800, "1700000001.010"))
	s.record(mediaPacket(false, 12002, 101, 65535, 960, "1700000001.030"))
	s.record(mediaPacket(false, 12002, 0, 0, 1120, "1700000001.050"))
	got := s.snapshot().RTP
	if len(got) != 2 || got[0].LossPercent == nil || *got[0].LossPercent != 0 || got[0].JitterMS != nil ||
		got[0].Packets != 2 || got[1].Packets != 1 || got[1].CallID != "ivr" {
		t.Fatalf("mixed payload types on one SSRC should share sequence space: %+v", got)
	}
}

func TestLiveCaptureDoesNotReopenCancelledEarlyMedia(t *testing.T) {
	for _, tc := range []struct {
		name                     string
		early, cancel, final, ok bool
	}{
		{"late 183 after CANCEL and 487", true, true, true, false},
		{"late 183 before final response", true, true, false, false},
		{"487 without prior early dialog", false, false, true, false},
		{"2xx crosses CANCEL", true, true, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := captureSession()
			s.record(signal("cancel", "INVITE", 1, 0, "", "10.0.0.2", "audio 12000 RTP/AVP 0"))
			early := signal("cancel", "INVITE", 1, 183, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0")
			if tc.early {
				s.record(early)
			}
			if tc.cancel {
				s.record(signal("cancel", "CANCEL", 1, 0, "", "", ""))
			}
			if tc.final {
				s.record(signal("cancel", "INVITE", 1, 487, "remote", "", ""))
			}
			s.record(early)
			if tc.ok {
				s.record(signal("cancel", "INVITE", 1, 200, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0"))
			}
			s.record(mediaPacket(false, 12002, 0, 1, 0, "1700000001.01"))
			want := ""
			if tc.ok {
				want = "cancel"
			}
			streams := s.snapshot().RTP
			if len(streams) != 1 || streams[0].CallID != want || streams[0].Ambiguous {
				t.Fatalf("unexpected ownership after cancellation: %+v", streams)
			}
		})
	}
}

func TestLiveCaptureLateOfferAndDynamicClock(t *testing.T) {
	s := captureSession()
	s.record(signal("late", "INVITE", 1, 0, "", "", ""))
	withClock := func(line string) string {
		columns := strings.Split(line, "\t")
		columns[25], columns[26], columns[27] = "DynamicRTP-Type-111|111", "opus", "48000"
		return strings.Join(columns, "\t")
	}
	s.record(withClock(signal("late", "INVITE", 1, 200, "remote", "10.0.0.3", "audio 12002 RTP/AVP 111")))
	s.record(withClock(signal("late", "ACK", 1, 0, "remote", "10.0.0.2", "audio 12000 RTP/AVP 111")))
	s.record(mediaPacket(true, 12002, 111, 1, 10000, "1700000001.100123"))
	s.record(mediaPacket(true, 12002, 111, 2, 10960, "1700000001.120123"))
	out := s.snapshot()
	if len(out.RTP) != 1 || out.RTP[0].CallID != "late" || out.RTP[0].JitterMS == nil || *out.RTP[0].JitterMS != 0 {
		t.Fatalf("late offer did not honor the 48 kHz clock: %+v", out.RTP)
	}
	body, err := json.Marshal(out)
	if err != nil || strings.Contains(string(body), "RTP/AVP") || strings.Contains(string(body), "z9hG4bK-") {
		t.Fatal("SDP or transaction fields leaked into displayed data")
	}
}
