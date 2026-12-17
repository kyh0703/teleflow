package livecapture

import (
	"fmt"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func atMS(line string, ms int) string {
	_, rest, _ := strings.Cut(line, "\t")
	return fmt.Sprintf("%d.%03d\t%s", 1700000000+ms/1000, ms%1000, rest)
}

func diagnosisCall(id string) *session {
	s := captureSession()
	negotiate(s, id, 1, 12002)
	s.record(signal(id, "ACK", 1, 0, "remote", "", ""))
	return s
}

func diagnosticPacket(s *session, reverse bool, seq, ms int) {
	s.record(atMS(mediaPacket(reverse, 12002, 0, seq, seq*160, "0"), ms))
}

func TestLiveCaptureDiagnosisMissingACKGraceAndRepair(t *testing.T) {
	s := captureSession()
	negotiate(s, "trunk", 1, 12002)
	s.record(atMS(signal("trunk", "INVITE", 1, 200, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0"), 2400))
	s.record(atMS(signal("trunk", "ACK", 2, 0, "remote", "", ""), 2700))
	s.record(atMS(signal("trunk", "ACK", 1, 0, "other", "", ""), 3000))
	if alerts := s.snapshot().Diagnostics; len(alerts) != 0 {
		t.Fatalf("warned before three seconds: %+v", alerts)
	}
	s.record(atMS(signal("other-call", "ACK", 1, 0, "remote", "", ""), 3001))
	alerts := s.snapshot().Diagnostics
	if len(alerts) != 1 || alerts[0].Kind != "missing-ack" || alerts[0].CallID != "trunk" || alerts[0].Code != 200 || alerts[0].CSeq != 1 ||
		alerts[0].Source != "10.0.0.2:5060" || alerts[0].Destination != "10.0.0.3:5060" || alerts[0].ElapsedMS != 3000 {
		t.Fatalf("wrong INVITE or retransmission reset the deadline: %+v", alerts)
	}
	s.record(atMS(signal("trunk", "ACK", 1, 0, "remote", "", ""), 3500))
	s.record(atMS(signal("trunk", "INVITE", 1, 200, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0"), 9000))
	if got := s.snapshot().Diagnostics; len(got) != 0 {
		t.Fatalf("late matching ACK did not clear the warning: %+v", got)
	}
}

func TestLiveCaptureDiagnosisEarlyUpdateKeepsNewMediaAndInviteACK(t *testing.T) {
	for _, tc := range []struct {
		name string
		ack  bool
		want string
	}{
		{"missing initial ACK", false, "missing-ack"},
		{"one-way on updated ports", true, "one-way-rtp"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := captureSession()
			s.record(signal("early", "INVITE", 1, 0, "", "10.0.0.2", "audio 12000 RTP/AVP 0"))
			s.record(signal("early", "INVITE", 1, 183, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0"))
			s.record(signal("early", "UPDATE", 2, 0, "remote", "10.0.0.2", "audio 12000 RTP/AVP 0"))
			s.record(signal("early", "UPDATE", 2, 200, "remote", "10.0.0.3", "audio 12004 RTP/AVP 0"))
			s.record(signal("early", "INVITE", 1, 200, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0"))
			if tc.ack {
				s.record(signal("early", "ACK", 1, 0, "remote", "", ""))
			}
			for i := range 81 {
				s.record(atMS(mediaPacket(false, 12004, 0, i, i*320, "0"), 20+i*40))
			}
			diagnosticPacket(s, false, 90, 3300)
			view := s.snapshot()
			if len(view.RTP) != 2 || view.RTP[0].CallID != "early" || view.RTP[1].CallID != "" {
				t.Fatalf("INVITE final response restored obsolete ports: %+v", view.RTP)
			}
			if len(view.Diagnostics) != 1 || view.Diagnostics[0].Kind != tc.want ||
				(!tc.ack && view.Diagnostics[0].CSeq != 1) ||
				(tc.ack && view.Diagnostics[0].Destination != "10.0.0.3:12004") {
				t.Fatalf("missing %s after early UPDATE: %+v", tc.want, view.Diagnostics)
			}
		})
	}
}

func TestLiveCaptureDiagnosisIdleACKTimerStopsWithCapture(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		running, stopped := captureSession(), captureSession()
		negotiate(running, "in-progress", 1, 12002)
		negotiate(stopped, "short-capture", 1, 12002)
		time.Sleep(2 * time.Second)
		stopped.stoppedAt = time.Now()
		time.Sleep(time.Second)
		if got := running.snapshot().Diagnostics; len(got) != 1 || got[0].ElapsedMS != 3000 {
			t.Fatalf("silent connection did not trigger a live warning: %+v", got)
		}
		if got := stopped.snapshot().Diagnostics; len(got) != 0 {
			t.Fatalf("ACK timer continued beyond capture end: %+v", got)
		}
	})
}

func TestLiveCaptureDiagnosisDoesNotCountAmbiguousGapsAsLoss(t *testing.T) {
	s := diagnosisCall("first")
	for i := range 60 {
		diagnosticPacket(s, false, i, 5+i*20)
	}
	negotiate(s, "second", 1, 12002)
	s.record(signal("second", "ACK", 1, 0, "remote", "", ""))
	for i := range 60 {
		diagnosticPacket(s, false, 60+i, 1205+i*20)
	}
	s.record(atMS(signal("second", "BYE", 2, 0, "remote", "", ""), 2400))
	for i := range 60 {
		diagnosticPacket(s, false, 120+i, 2405+i*20)
	}
	if got := s.snapshot().Diagnostics; len(got) != 0 {
		t.Fatalf("mixed the two observation windows across a port collision: %+v", got)
	}
}

func TestLiveCaptureDiagnosisReinviteHoldEndsOneWaySample(t *testing.T) {
	s := diagnosisCall("hold")
	for i := range 110 {
		diagnosticPacket(s, false, i, 20+i*20)
	}
	if len(s.snapshot().Diagnostics) != 1 {
		t.Fatal("missing live one-way warning before hold")
	}
	offer := signal("hold", "INVITE", 2, 0, "remote", "10.0.0.2", "audio 12000 RTP/AVP 0")
	s.record(atMS(strings.Replace(offer, "sendrecv", "restricted", 1), 2300))
	s.record(atMS(signal("hold", "INVITE", 2, 200, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0"), 2400))
	s.record(atMS(signal("hold", "ACK", 2, 0, "remote", "", ""), 2500))
	for i := range 110 {
		diagnosticPacket(s, false, 110+i, 2600+i*20)
	}
	if got := s.snapshot().Diagnostics; len(got) != 0 {
		t.Fatalf("hold kept an obsolete one-way warning: %+v", got)
	}
}

func TestLiveCaptureDiagnosisDoesNotRequireACKForRejectedOrUnseenInvite(t *testing.T) {
	s := captureSession()
	s.record(signal("rejected", "INVITE", 1, 0, "", "", ""))
	s.record(signal("rejected", "INVITE", 1, 486, "remote", "", ""))
	s.record(signal("other", "INVITE", 3, 200, "remote", "", ""))
	s.record(atMS(signal("other", "OPTIONS", 4, 200, "", "", ""), 9000))
	if got := s.snapshot().Diagnostics; len(got) != 0 {
		t.Fatalf("unrelated final response created a missing ACK warning: %+v", got)
	}
}

func TestLiveCaptureDiagnosisOneWayRecoversAndSurvivesBye(t *testing.T) {
	s := diagnosisCall("one-way")
	for seq := 1; seq <= 50; seq++ {
		diagnosticPacket(s, false, seq, seq*40)
	}
	if got := s.snapshot().Diagnostics; len(got) != 0 {
		t.Fatalf("short sample classified as a fault: %+v", got)
	}
	diagnosticPacket(s, false, 51, 2040)
	alerts := s.snapshot().Diagnostics
	if len(alerts) != 1 || alerts[0].Kind != "one-way-rtp" || alerts[0].Source != "10.0.0.2:12000" || alerts[0].Destination != "10.0.0.3:12002" ||
		alerts[0].Packets != 51 || alerts[0].ElapsedMS != 2000 || alerts[0].CallID != "one-way" {
		t.Fatalf("missing observed RTP direction or sample count: %+v", alerts)
	}
	diagnosticPacket(s, true, 1, 2100)
	if got := s.snapshot().Diagnostics; len(got) != 0 {
		t.Fatalf("reverse media did not clear the warning: %+v", got)
	}
	for seq := 2; seq <= 51; seq++ {
		diagnosticPacket(s, true, seq, 2100+(seq-1)*40)
	}
	s.record(atMS(signal("one-way", "BYE", 2, 0, "remote", "", ""), 4200))
	diagnosticPacket(s, false, 52, 4300)
	got := s.snapshot().Diagnostics
	if len(got) != 1 || got[0].Source != "10.0.0.3:12002" || got[0].CallID != "one-way" {
		t.Fatalf("BYE or post-call packets destroyed the finished-call evidence: %+v", got)
	}
}

func TestLiveCaptureDiagnosisExcludesHoldEarlyAndAmbiguousMedia(t *testing.T) {
	for _, mode := range []string{"restricted-offer", "restricted-answer", "early", "ambiguous", "duplicate", "unknown-direction", "unlinked"} {
		t.Run(mode, func(t *testing.T) {
			s := captureSession()
			offer := signal("test", "INVITE", 1, 0, "", "10.0.0.2", "audio 12000 RTP/AVP 0")
			answer := signal("test", "INVITE", 1, 200, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0")
			switch mode {
			case "restricted-offer":
				offer = strings.Replace(offer, "sendrecv", "restricted", 1)
			case "restricted-answer":
				answer = strings.Replace(answer, "sendrecv", "restricted", 1)
			case "unknown-direction":
				answer = strings.TrimSuffix(answer, "sendrecv")
			case "early":
				answer = signal("test", "INVITE", 1, 183, "remote", "10.0.0.3", "audio 12002 RTP/AVP 0")
			case "ambiguous":
				negotiate(s, "other", 1, 12002)
				s.record(signal("other", "ACK", 1, 0, "remote", "", ""))
			}
			if mode != "unlinked" {
				s.record(offer)
				s.record(answer)
				if mode != "early" {
					s.record(signal("test", "ACK", 1, 0, "remote", "", ""))
				}
			}
			for i := range 90 {
				seq := i + 1
				if mode == "duplicate" {
					seq = 1
				}
				diagnosticPacket(s, false, seq, 100+i*40)
			}
			if got := s.snapshot().Diagnostics; len(got) != 0 {
				t.Fatalf("unreliable observation triggered a diagnosis: %+v", got)
			}
		})
	}
}

func TestLiveCaptureDiagnosisHighLossUsesUniqueSequenceNumbers(t *testing.T) {
	s := diagnosisCall("trunk")
	for seq := 1; seq <= 60; seq++ {
		if seq == 2 || seq == 12 || seq == 15 {
			continue
		}
		pt := 0
		if seq%10 == 0 {
			pt = 101
		}
		s.record(atMS(mediaPacket(false, 12002, pt, seq, 160*seq, "0"), seq*20))
		if seq == 50 {
			if got := s.snapshot().Diagnostics; len(got) != 0 {
				t.Fatalf("warned on fewer than 50 unique packets: %+v", got)
			}
		}
	}
	diagnosticPacket(s, false, 60, 1210)
	got := s.snapshot().Diagnostics
	if len(got) != 1 || got[0].Kind != "high-loss" || got[0].LossPercent != 5 || got[0].Packets != 57 || got[0].Lost != 3 || got[0].Expected != 60 ||
		got[0].SSRC != "0xaaaa0001" || got[0].CallID != "trunk" {
		t.Fatalf("expected precisely one 5%% loss alert across both payloads: %+v", got)
	}
	diagnosticPacket(s, false, 12, 1230)
	if got := s.snapshot().Diagnostics; len(got) != 0 {
		t.Fatalf("out-of-order recovery failed to clear the alert: %+v", got)
	}
}
